/**
 * Wave A / 线 A2 回归守门：
 * - 高危交互止血（关闭守卫/弹窗/输入法/预算常量/首页纪念日与跟进/静默吞错/永久删除/隐私遮挡/速记）；
 * - 主包瘦身：22 个低频弹窗/抽屉迁入 contacts-lowfreq 懒分包，主包不静态导入。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const dashboard = () => read("src/components/dashboard/DashboardView.svelte");
const personDetail = () => read("src/components/people/PersonDetail.svelte");

test("关闭守卫：层级 >=1360、无保存出口默认聚焦取消、busy 有可见提示", () => {
    const scss = read("src/index.scss");
    assert.match(scss, /\.lvct-closeguard\s*\{[\s\S]*?--lvct-z-guard:\s*1360;/);
    const guard = read("src/components/close-guard.ts");
    assert.match(guard, /const defaultFocusChoice: CloseGuardChoice = summary\.canSave \? "save" : "cancel";/);
    assert.match(guard, /button\[data-choice='\$\{defaultFocusChoice\}'\]/);
    assert.doesNotMatch(guard, /\.lvct-closeguard__panel button:last-child/);
    assert.match(guard, /showCloseGuardBusyHint/);
    assert.match(guard, /text\("guardBusyHint"/);
    assert.match(guard, /__lvctCloseGuardRemoteItems/);
});

test("弹窗与浮层：focusTrap 在挂载后激活、遮罩/关闭走 canDismiss、移动关闭钮 44px、Escape 输入法护栏", () => {
    const dialog = read("src/libs/dialog.ts");
    const appendIdx = dialog.indexOf('appendChild(args.ele)');
    const trapIdx = dialog.indexOf("focusTrap.activate()");
    assert.ok(appendIdx > 0 && trapIdx > appendIdx, "focusTrap.activate() 必须在 appendChild(args.ele) 之后");
    assert.match(dialog, /const canDismiss = \(\) => !args\.canDismiss \|\| args\.canDismiss\(\) !== false;/);
    assert.match(dialog, /if \(allowed && isScrim\(e\.target\)\) \{[\s\S]{0,80}if \(!closed && canDismiss\(\)\)/);
    assert.match(dialog, /closeBtn\.onclick = \(\) => \{[\s\S]{0,80}if \(!closed && canDismiss\(\)\)/);
    assert.match(dialog, /min-width:44px;min-height:44px;width:44px;height:44px/);
    const coordinator = read("src/panels/ui-coordinator.ts");
    assert.match(coordinator, /min-width:44px;min-height:44px;width:44px;height:44px/);
    const popover = read("src/libs/popover.ts");
    assert.match(popover, /const onKeyDown = \(event: KeyboardEvent\) => \{[\s\S]{0,120}event\.isComposing \|\| event\.keyCode === 229/);
});

test("Doctor 预算常量与 bundle-budget.json 同源", () => {
    const index = read("src/index.ts");
    const budget = JSON.parse(read("bundle-budget.json"));
    assert.equal(budget.ratchetBaselineBytes, 707022);
    assert.match(index, /const ratchetBytes = Math\.floor\(707022 \* 1\.02\);/);
    assert.doesNotMatch(index, /686751/);
});

test("首页：纪念日独立提醒不误用生日通道，保留安全问候与预填速记弹窗", () => {
    const src = dashboard();
    assert.match(src, /dismissAnniversaryUntil/);
    assert.match(src, /dismissAnniversaryReminder/);
    assert.match(src, /resumeAnniversaryReminder/);
    // 纪念日分支不得出现生日通道的跳过/不再提醒按钮
    const branchStart = src.indexOf("{#if anniversaryReason}");
    assert.ok(branchStart > 0);
    const branchEnd = src.indexOf("{/if}", branchStart);
    const branch = src.slice(branchStart, branchEnd);
    assert.doesNotMatch(branch, /dismissBirthday/);
    assert.match(branch, /dismissAnniversaryUntil/);
    // 仅纪念日卡只打开问候草稿，不直写互动/不触碰 birthday 提醒
    const greetStart = src.indexOf("async function greetBirthdayOrAnniversary");
    const greetEnd = src.indexOf("async function handleGenerateWeeklyDigest", greetStart);
    const greet = src.slice(greetStart, greetEnd);
    assert.match(greet, /if \(!isBirthday\) return;/);
    assert.match(greet, /await facade\.dismissReminder\(person\.docId, "birthday"/);
    assert.match(src, /onOpenDetail\(card\.person, "activity"\);\s*\}\s*\}\}>\s*\{hasBirthday \? "已微信问候" : text\("annivOpenGreetingDraft"/);
    assert.match(src, /onLogInteraction: async \(person: ContactSummary, defaultNote\?: string\) => \{[\s\S]{0,900}openQuickRecordDialog/);
});

test("首页：逾期跟进延后 7 天为真实 custom +7，撤销恢复真实原到期日", () => {
    const src = dashboard();
    assert.match(src, /snoozeFollowUp\(topFollowUp\.followUpId, "custom", "7天后", topFollowUp\.label \|\| card\.person\.name, addDaysToToday\(7\)\)/);
    assert.match(src, /const originalDueDate = data\?\.followUps\?\.find\(\(card\) => card\.item\.id === id\)\?\.item\.dueDate \?\? toLocalToday\(\);/);
    assert.match(src, /setUndo\(`已将「\$\{title\}」推迟到\$\{label\}`, \(\) => facade\.snoozeFollowUp\(id, "custom", originalDueDate\)\);/);
    assert.doesNotMatch(src, /snoozeFollowUp\([^)]*"nextMonday", "7天后"/);
});

test("首页：第 4 张统计卡口径与点击一致，右栏速记统一复用 Composer 关闭守卫", () => {
    const src = dashboard();
    assert.match(src, /lvct-dash__stat--never[\s\S]{0,900}data\.neverContacted/);
    assert.match(src, /dashStatNeverFt/);
    assert.match(src, /<QuickRecordComposer[\s\S]{0,600}inputWrapClass="lvct-dash__rail-input-row"/);
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /const guardedClose = useCloseGuard\(guardItem\)/);
});

test("人物详情：7 个子模块读取失败均有可读错误+重试，不再静默空态", () => {
    const src = personDetail();
    for (const flag of [
        "kinshipsReadFailed",
        "promisesReadFailed",
        "lifecycleReadFailed",
        "scratchpadsReadFailed",
        "socialPreferencesReadFailed",
        "itinerariesReadFailed",
        "originReadFailed",
    ]) {
        assert.match(src, new RegExp(`let ${flag} = \\$state\\(false\\)`), `${flag} 状态应存在`);
    }
    for (const loader of ["loadKinships", "loadPromises", "loadLifecycleStage", "loadScratchpads", "loadSocialPreferences", "loadItineraries", "loadOrigin"]) {
        const idx = src.indexOf(`async function ${loader}`);
        assert.ok(idx > 0, `${loader} 应存在`);
        const slice = src.slice(idx, idx + 1600);
        assert.match(slice, /ReadFailed = true;/, `${loader} 失败时应置读取失败标记`);
        assert.match(slice, /读取失败/);
    }
    assert.match(src, /kinshipsReadFailed[\s\S]{0,300}loadKinships\(\)\}>\{text\("retryRead"/);
    assert.match(src, /promisesReadFailed[\s\S]{0,300}loadPromises\(\)\}>\{text\("retryRead"/);
    assert.match(src, /lifecycleReadFailed[\s\S]{0,300}loadLifecycleStage\(\)\}>\{text\("retryRead"/);
    assert.match(src, /scratchpadsReadFailed[\s\S]{0,300}loadScratchpads\(\)\}>\{text\("retryRead"/);
    assert.match(src, /socialPreferencesReadFailed[\s\S]{0,300}loadSocialPreferences\(\)\}>\{text\("retryRead"/);
    assert.match(src, /itinerariesReadFailed[\s\S]{0,300}loadItineraries\(\)\}>\{text\("retryRead"/);
    assert.match(src, /originReadFailed[\s\S]{0,300}loadOrigin\(\)\}>\{text\("retryRead"/);
});

test("人物详情：6 处永久删除有确认，Tab 3 通讯号码按隐私盾遮挡", () => {
    const src = personDetail();
    for (const fn of ["handleRemoveChannel", "handleRemoveFact", "handleRemoveAnniversary", "handleRemoveProject", "removeLightweightOrg"]) {
        const start = src.indexOf(`async function ${fn}`);
        assert.ok(start > 0, `${fn} 应存在`);
        const body = src.slice(start, start + 1100);
        assert.match(body, /confirmDialog\(/, `${fn} 必须确认`);
        assert.match(body, /if \(!confirmed\) return;/, `${fn} 取消时不得删除`);
    }
    const prefs = read("src/components/people/PersonSocialPreferences.svelte");
    const prefStart = prefs.indexOf("async function handleRemove");
    const prefBody = prefs.slice(prefStart, prefStart + 900);
    assert.match(prefBody, /confirmDialog\(/);
    assert.match(prefBody, /if \(!confirmed\) return;/);

    assert.match(src, /const isChannelMasked = privacyMaskActive && revealSeconds === 0 && \(ch\.type === "phone" \|\| ch\.type === "wechat" \|\| ch\.type === "email"\)\}/);
    assert.match(src, /const displayChannelValue = isChannelMasked \? maskContactValue\(ch\.type, ch\.value\) : ch\.value\}/);
    assert.match(src, /\{#if actionHref && !isChannelMasked\}[\s\S]{0,180}displayChannelValue/);
    assert.match(src, /\{:else\}\s*<span class="lvct-channel-val-text">\{displayChannelValue\}<\/span>/);
});

test("首页各中心弹窗：读取失败可读错误+重试，操作失败与读取失败分离", () => {
    const anniv = read("src/components/dashboard/AnniversariesHubDialog.svelte");
    assert.match(anniv, /let loadError = \$state\(""\);/);
    assert.match(anniv, /loadAnniversaries/);
    assert.match(anniv, /loadError[\s\S]{0,300}onclick=\{\(\) => \(loadVersion \+= 1\)\}/);
    assert.match(anniv, /let syncError = \$state\(""\);/);
    assert.match(anniv, /syncError = .*requestErrorMessage\(err\)/);

    const pre = read("src/components/dashboard/PreMeetingHubDialog.svelte");
    assert.match(pre, /let loadError = \$state\(""\);/);
    assert.match(pre, /loadDossiers/);
    assert.match(pre, /loadError[\s\S]{0,300}onclick=\{\(\) => \(loadVersion \+= 1\)\}/);

    const review = read("src/components/dashboard/ReviewReportDialog.svelte");
    assert.match(review, /let createError = \$state\(""\);/);
    assert.match(review, /catch \(error\) \{\s*if \(alive\) createError = requestErrorMessage\(error\);/);
    assert.match(review, /reviewCreateDocFailed/);

    const exchanges = read("src/components/dashboard/ExchangesHubDialog.svelte");
    assert.match(exchanges, /let loadError = \$state\(""\);/);
    assert.match(exchanges, /let actionError = \$state\(""\);/);
    assert.doesNotMatch(exchanges, /\berrorText\b/);
    assert.match(exchanges, /\{:else if loadError\}/);
    assert.match(exchanges, /\{#if actionError\}/);
});

test("统一速记 Composer：模板非空不覆盖、空备注禁存要点、互动已保存与要点待重试分态", () => {
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /const existing = note\.trim\(\);/);
    assert.match(composer, /if \(!existing\) \{\s*note = chipNote;/);
    assert.match(composer, /confirmDialog\(\{[\s\S]{0,300}quickRecordTemplateAppendMsg/);
    assert.match(composer, /quickRecordEmptyNoteCannotFact/);
    assert.match(composer, /factPendingRetry = \$state\(false\)/);
    assert.match(composer, /quickRecordInteractionSaved/);
    assert.match(composer, /quickRecordFactPending/);
    for (const rel of ["src/components/people/QuickRecordDialog.svelte", "src/components/dashboard/MobileQuickRecordModal.svelte"]) {
        const src = read(rel);
        assert.match(src, /import QuickRecordComposer/);
        assert.match(src, /onSave=\{handleComposerSave\}/);
    }
    const dash = dashboard();
    assert.match(dash, /<QuickRecordComposer/);
    const detail = personDetail();
    assert.equal((detail.match(/<QuickRecordComposer/g) ?? []).length, 1, "概览改为结构化速览后仅活动页保留统一 Composer");
});

test("主包瘦身：22 个低频弹窗/抽屉进入 contacts-lowfreq 懒分包，主包不再静态导入", () => {
    const components = [
        "AddPersonDialog",
        "CaptureDialog",
        "OrgsView",
        "OrganizationProfileEditor",
        "AnniversariesHubDialog",
        "TrashDrawer",
        "OccasionsHubDialog",
        "ReviewReportDialog",
        "ImportDialog",
        "PreMeetingHubDialog",
        "CoolingRadarDialog",
        "ContactMergeWizard",
        "TemplateManager",
        "QuickFillDialog",
        "TidyDrawer",
        "InitWizard",
        "ProfileCompletionDialog",
        "ExchangesHubDialog",
        "SelectionToInteractionModal",
        "BusinessCardModal",
        "BatchLifecycleStageModal",
        "ContactOrganizationDialog",
    ];
    const host = [
        read("src/chunks/SettingsChunkHost.svelte"),
        read("src/chunks/DataIoChunkHost.svelte"),
        read("src/chunks/HubChunkHost.svelte"),
    ].join("\n");
    const types = read("src/chunks/contacts-lowfreq-types.ts");
    for (const name of components) {
        assert.match(host, new RegExp(`import ${name} from "\\.\\./components/(?:[^"/]+/)?${name}\\.svelte"`), `${name} 必须在低频分包宿主内静态导入`);
    }
    for (const name of ["add-person", "capture", "orgs-view", "org-profile-editor", "anniversaries-hub", "trash-drawer", "occasions-hub", "review-report", "import-dialog", "pre-meeting-hub", "cooling-radar", "contact-merge-wizard", "template-manager", "quick-fill", "tidy-drawer", "init-wizard", "profile-completion", "exchanges-hub", "selection-to-interaction", "business-card", "batch-lifecycle-stage", "contact-organization"]) {
        assert.ok(types.includes(`"${name}"`), `类型应注册 ${name}`);
        assert.ok(host.includes(`current.name === "${name}"`), `宿主应有 ${name} 分支`);
    }
    const mainFiles = [
        "src/components/Workbench.svelte",
        "src/components/WorkbenchRoot.svelte",
        "src/components/people/PeopleView.svelte",
        "src/components/people/PersonDetail.svelte",
        "src/components/dashboard/DashboardView.svelte",
        "src/panels/ui-coordinator.ts",
    ];
    for (const file of mainFiles) {
        const src = read(file);
        for (const name of components) {
            assert.doesNotMatch(src, new RegExp(`import ${name} from`), `${file} 不得静态导入 ${name}`);
        }
    }
    // 仅 SettingsView（已在分包内）可静态引用 ReviewReportDialog
    assert.match(read("src/components/SettingsView.svelte"), /import ReviewReportDialog from "\.\/dashboard\/ReviewReportDialog\.svelte"/);
    // 关闭守卫与 requestClose 透传跨分包桥接
    const lazy = read("src/components/LazyContactsLowFreq.svelte");
    assert.match(lazy, /export function requestClose\(\): Promise<boolean>/);
    assert.match(read("src/libs/chunk-loader.ts"), /requestClose\?\(\): Promise<boolean>/);
    for (const hostFile of ["SettingsChunkHost.svelte", "DataIoChunkHost.svelte", "HubChunkHost.svelte"]) {
        assert.match(read(`src/chunks/${hostFile}`), /export async function requestClose\(\): Promise<boolean>/);
    }
    // OrgsView 保留 getContext 正负契约并支持主包回退注入同一 IOrgContext
    const orgs = read("src/components/org/OrgsView.svelte");
    assert.match(orgs, /getContext<IOrgContext[\s\S]*?>\(CONTACTS_CONTEXT_KEY\)/);
    assert.match(orgs, /const activeOrg = contextOrg \?\? orgContext;/);
    assert.match(read("src/components/Workbench.svelte"), /orgContext: facade/);
});
