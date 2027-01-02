import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");

const statusNotice = read("src/components/StatusNotice.svelte");
const lvctDialog = read("src/components/LvctDialog.svelte");
const dialogTs = read("src/libs/dialog.ts");
const mobileSearch = read("src/components/dashboard/MobileGlobalSearchModal.svelte");
const workbench = read("src/components/Workbench.svelte");
const coordinator = read("src/panels/ui-coordinator.ts");
const indexTs = read("src/index.ts");
const dataEvents = read("src/libs/data-events.ts");
const facade = read("src/services/contact-facade-methods.ts");
const personDetail = read("src/components/people/PersonDetail.svelte");
const viewState = read("src/components/ViewState.svelte");
const dashboard = read("src/components/dashboard/DashboardView.svelte");
const zh = JSON.parse(read("public/i18n/zh-CN.json"));
const en = JSON.parse(read("public/i18n/en.json"));

test("T-P0-08 UI-11: 通知条以 220 档进入 lvSurfaceStack，弹窗 350 档优先消费 Esc", () => {
    assert.match(statusNotice, /import \{ lvSurfaceStack \} from "\.\.\/libs\/lv-notice-kit"/);
    assert.match(statusNotice, /priority:\s*220/, "通知条应压在 220 档（低于弹窗 350）");
    assert.match(statusNotice, /lvSurfaceStack\.push\(\{[\s\S]{0,220}?dismiss:\s*dismissFromSurface/, "通知条应注册 dismiss 回调");
    assert.match(statusNotice, /releaseSurface\?\.\(\)/, "清理时必须释放浮层栈条目");
    assert.match(statusNotice, /\.lvct-closeguard, \.lvct-confirm-dialog-root, \.lvct-card-viewer-modal, \.b3-dialog/, "存在更高阻断层时通知条让出 Esc");
    assert.match(statusNotice, /function dismissFromSurface\(\): boolean \{[\s\S]{0,700}?if \(hasBlockingModal\(\)\) return false;/, "阻断层在场不能吞 Esc");
    assert.match(statusNotice, /previousActive\.focus\(\{ preventScroll: true \}\)/, "关闭通知后焦点回落");

    assert.match(lvctDialog, /import \{ lvSurfaceStack \} from "\.\.\/libs\/lv-notice-kit"/);
    assert.match(lvctDialog, /priority:\s*350/, "弹窗应以 350 档压在通知条之上");
    assert.match(lvctDialog, /dismiss:\s*dismissFromSurface/);
    assert.match(lvctDialog, /function dismissFromSurface\(\): boolean \| "keep"/);
    assert.match(lvctDialog, /const childScope = openChildPopoverScope\(\);[\s\S]{0,120}?childScope\(\);[\s\S]{0,80}?return "keep";/, "弹窗内子浮层（选人器）优先消费 Esc，不连关两层");
    assert.match(dialogTs, /priority:\s*350/);
    assert.match(dialogTs, /layer:\s*"modal"/);
});

test("T-P0-08 UI-13: 移动端全局搜索跳文档先收起全屏工作台，避免双画布叠加", () => {
    assert.match(workbench, /hostCloseChannel\.request = \(close\) => \{[\s\S]{0,240}?canLeave\.requestClose\(\)[\s\S]{0,260}?return pending as unknown as void;/, "工作台关闭通道回传 canLeave 结果");
    assert.match(coordinator, /requestCloseWorkbenchDialog\(this: any\): Promise<boolean>/, "协调器提供可等待的工作台关闭请求");
    assert.match(coordinator, /openDoc\(this: any, docId: string, options\?: OpenDocOptions\) \{[\s\S]{0,900}?if \(!this\.settings\) \{[\s\S]{0,160}?this\.openWorkbench\(\);[\s\S]{0,120}?return;[\s\S]{0,1200}?if \(this\.isMobile && this\.workbenchDialog\) \{[\s\S]{0,240}?return this\.requestCloseWorkbenchDialog\(\)\.then\(\(closed: boolean\) => \{[\s\S]{0,220}?return openDocument\(\);/, "移动端打开文档前先异步关闭工作台");
    assert.match(coordinator, /openSiYuanDocument\(this\.app, docId, options\)[\s\S]{0,320}?\.catch\(/, "打开文档失败必须显式报错");
    assert.match(coordinator, /workbenchDialogWaiters/, "关闭等待队列须在 destroyCallback 中结算");
    assert.match(mobileSearch, /function resultKind\(item: LvSearchResultItem\): ResultKind/, "移动搜索按结果类型分流，兼容英文类别");
    assert.match(mobileSearch, /id\.startsWith\("contact_"\)/);
    assert.match(mobileSearch, /id\.startsWith\("org_"\)/);
    assert.match(mobileSearch, /text\("ui\.omniSearchAria"/, "移动搜索无障碍标签走词条");
    assert.match(mobileSearch, /text\("ui\.omniSearchPlaceholder"/, "移动搜索占位符走词条");
});

test("T-P0-08 FUNC-14: 去记录精准定位跟进区并柔和高亮 3 秒", () => {
    assert.match(dataEvents, /target\?: "followup"/);
    assert.match(dataEvents, /highlightMs\?: number/);
    assert.match(facade, /target:\s*"followup",\s*highlightMs:\s*3000/, "提醒卡去记录携带跟进定位与 3 秒高亮");
    assert.match(facade, /const workbenchMounted[\s\S]{0,420}?if \(!workbenchMounted\) this\.openWorkbench\("people"\)/, "只打开一次工作台，避免二次切换关掉详情");
    assert.match(workbench, /highlightTarget=\{detailHighlightTarget\}/);
    assert.match(workbench, /highlightMs=\{detailHighlightMs\}/);
    assert.match(workbench, /request\.target === "followup" \? \{ target: "followup", highlightMs: request\.highlightMs \}/);
    assert.match(workbench, /showDetail\(person, "followup", options\.highlightMs \?\? 3000\)/);
    assert.match(personDetail, /highlightTarget = "",\s*highlightMs = 3000,/);
    assert.match(personDetail, /pulsedFollowUpSection = true;/, "到达后跟进区柔和高亮");
    assert.match(personDetail, /followUpPulseTimer = setTimeout\(/, "高亮计时器 3 秒后消退");
    assert.match(personDetail, /if \(followUpPulseTimer\) clearTimeout\(followUpPulseTimer\);/, "销毁时清理计时器");
    assert.match(personDetail, /id="lvct-detail-followups"/, "跟进区可被精准滚动定位");
    assert.match(personDetail, /scrollIntoView\?\.\(\{ behavior: reduced \? "auto" : "smooth", block: "start" \}\)/);
    assert.match(personDetail, /class:lvct-detail__section-pulsed=\{pulsedFollowUpSection\}/);
});

test("T-P0-08 FUNC-14: 冷启立即首跑提醒，数据变更后刷新徽章，列表读取均有兜底", () => {
    assert.match(coordinator, /onWorkspaceReadyRefreshed\(this: any\): void \{[\s\S]{0,360}?void this\.checkFollowups\(true\);/, "workspace ready 后立即首跑 checkFollowups(true)");
    assert.match(coordinator, /scheduleFollowupBadgeRefresh\(this: any, delayMs = 600\)/);
    assert.match(coordinator, /void this\.refreshFollowupDueCount\(\);/, "防抖后刷新徽章计数");
    assert.match(indexTs, /this\.scheduleFollowupBadgeRefresh\?\.\(\)/, "数据变更订阅触发徽章刷新");
    assert.match(indexTs, /topic === "people" \|\| topic === "all"/);
    // 所有 listContacts().then 调用都带 catch，避免未处理拒绝
    const thenChains = facade.match(/listContacts\(\)\.then\(/g) ?? [];
    const catchChains = facade.match(/\.catch\(\(err: unknown\) =>/g) ?? [];
    assert.ok(thenChains.length >= 3, "应保留原有 listContacts 后续链");
    assert.ok(catchChains.length >= thenChains.length, "listContacts 后续链必须全部兜底 catch");
});

test("T-P0-08 ViewState: 拆分 loading / error(可重试) / empty(带主钮) / unconfigured / ready", () => {
    assert.match(viewState, /state\?: "loading" \| "error" \| "empty" \| "unconfigured" \| "ready"/);
    assert.match(viewState, /const resolvedState = \$derived\.by\(/);
    assert.match(viewState, /onRetry\?: \(\) => void/);
    assert.match(viewState, /retrying = false/);
    assert.match(viewState, /data-state=\{resolvedState\}/);
    assert.match(viewState, /isError && onRetry/, "报错态给可重试按钮");
    assert.match(viewState, /actionLabel && onAction/, "空态给主按钮");
    assert.match(viewState, /resolvedState === "unconfigured"/, "未配置态独立呈现");
    assert.doesNotMatch(viewState, /strokeWidth=\{1\.8\}/);

    assert.match(dashboard, /state="error"[\s\S]{0,260}?onRetry=\{refresh\}/, "仪表盘错误态可直接重试");
    assert.match(dashboard, /state="unconfigured"/, "仪表盘未配置态与无数据分离");
    assert.match(dashboard, /state="empty"/, "仪表盘空态显式标注");
});

test("T-P0-08 FUNC-14: 完成跟进撤销条旁提供「+ 顺手记互动」", () => {
    assert.match(dashboard, /let undoRecordPerson: ContactSummary \| null = \$state\(null\)/);
    assert.match(dashboard, /setUndo\(`已完成「\$\{title\}」`, \(\) => facade\.setFollowUpStatus\(id, "open"\), person\)/, "完成跟进时记住联系人");
    assert.match(dashboard, /function quickRecordAfterFollowUp\(\): void \{[\s\S]{0,760}?openQuickRecordDialog\(\{[\s\S]{0,260}?onSaved: \(\) => \{ void refresh\(\); \}/, "撤销条旁调用统一速记弹窗");
    assert.match(dashboard, /onOpenDetail\(person, "activity"\)/, "未接线时回退到详情互动页签");
    assert.match(dashboard, /secondaryActionLabel=\{undoAction && undoRecordPerson \? text\("dashFollowUpQuickRecord"/);
    assert.match(dashboard, /onSecondaryAction=\{undoAction && undoRecordPerson \? quickRecordAfterFollowUp : undefined\}/);
    assert.match(statusNotice, /secondaryActionLabel && onSecondaryAction/, "通知条支持次级动作按钮");
});

test("T-P0-08 i18n: 新增词条双语齐备且英文无中文残留", () => {
    const keys = ["dashFollowUpQuickRecord", "ui.omniKinshipMember", "ui.omniSearchAria", "ui.omniSearchPlaceholder"];
    for (const key of keys) {
        assert.equal(typeof zh[key], "string", `zh-CN 缺 ${key}`);
        assert.equal(typeof en[key], "string", `en 缺 ${key}`);
        assert.ok(zh[key].trim().length > 0 && en[key].trim().length > 0, `${key} 不能为空`);
        assert.doesNotMatch(en[key], /[\u4e00-\u9fff]/, `en.${key} 不应含中文`);
    }
    assert.equal(zh["dashFollowUpQuickRecord"], "+ 顺手记互动");
});
