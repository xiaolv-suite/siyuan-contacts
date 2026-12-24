import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { translateText } from "../src/domain/translation.ts";
import ts from "typescript";

const root = resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");
const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;

function quickRecordController(props: Record<string, unknown> = {}) {
    const source = read("src/components/people/QuickRecordDialog.svelte");
    const script = source.match(/<script lang="ts">([\s\S]*?)<\/script>/)![1]
        .replace(/^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "");
    const js = ts.transpileModule(script, {compilerOptions: {target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.None}}).outputText;
    const cleanups: Array<() => void> = [];
    const closed: string[] = [];
    let guardInvocations = 0;
    let guardedClose: ((close: () => void) => Promise<void>) | undefined;
    const hostCloseChannel: {request?: (close: () => void) => void} = {};
    const person = {docId: "doc-1", itemId: "person-1", name: "Alice", group: "", phone: "", email: "", tags: [] as string[]};
    const allProps = {
        plugin: {},
        person,
        people: [person],
        i18n: {},
        onClose: () => closed.push("closed"),
        hostCloseChannel,
        ...props,
    };
    const derived = Object.assign((value: unknown) => value, {by: (fn: () => unknown) => fn});
    const api = new Function(
        "$props", "$state", "$derived", "$effect", "onMount", "useCloseGuard", "toLocalDateKey",
        `${js}\nreturn { setNote(value) { note = value; }, setBusy(value) { busy = value; } };`,
    )(
        () => allProps,
        (value: unknown) => value,
        derived,
        (effect: () => unknown) => { const cleanup = effect(); if (typeof cleanup === "function") cleanups.push(cleanup as () => void); },
        (mount: () => unknown) => { mount(); },
        (config: {dirty: () => boolean; busy: () => boolean}) => {
            guardedClose = async (close: () => void) => {
                guardInvocations += 1;
                if (config.busy() || config.dirty()) return;
                close();
            };
            return guardedClose;
        },
        () => "2026-12-24",
    );
    return {
        api,
        hostCloseChannel,
        closed,
        guardInvocations: () => guardInvocations,
        guardedClose: () => guardedClose,
        dispose: () => { for (const cleanup of cleanups.splice(0)) cleanup(); },
    };
}

test("CT-UX-05: 快速记一笔 dirty 关闭走 useCloseGuard 三选一，保存中禁关、空备注 Esc 直关", () => {
    const quick = read("src/components/people/QuickRecordDialog.svelte");
    assert.match(quick, /import \{ useCloseGuard \} from "\.\.\/close-guard"/);
    assert.match(quick, /const guardedClose = useCloseGuard\(\{[\s\S]*?dirty: \(\) => !interactionRecorded && \(note\.trim\(\)\.length > 0 \|\| type !== \(defaultType \|\| "meeting"\) \|\| date !== todayStr \|\| Boolean\(direction\) \|\| saveAsFact\)/);
    assert.match(quick, /save: async \(\) => \{[\s\S]*?const ok = await handleSave\(false\);[\s\S]*?if \(!ok\) throw new Error/);
    assert.match(quick, /async function handleSave\(closeAfter = true\): Promise<boolean>/);
    assert.match(quick, /if \(closeAfter\) onClose\(\);[\s\S]*?return true;/);
    assert.match(quick, /event\.key === "Escape"[\s\S]{0,120}void guardedClose\(onClose\)/);
    assert.match(quick, /onclick=\{\(\) => void guardedClose\(onClose\)\}/);
    assert.match(quick, /onclick=\{\(\) => void handleSave\(\)\}/);
    assert.match(quick, /busy: \(\) => busy/);
    assert.doesNotMatch(quick, /onclick=\{onClose\}/);

    const mobile = read("src/components/dashboard/MobileQuickRecordModal.svelte");
    assert.match(mobile, /import \{ useCloseGuard \} from "\.\.\/close-guard"/);
    assert.match(mobile, /const guardedClose = useCloseGuard\(\{[\s\S]*?dirty: \(\) => !interactionRecorded && \(note\.trim\(\)\.length > 0 \|\| type !== "meeting" \|\| date !== todayStr \|\| Boolean\(direction\) \|\| saveAsFact\)/);
    assert.match(mobile, /save: async \(\) => \{[\s\S]*?const ok = await handleSubmit\(false\);[\s\S]*?if \(!ok\) throw new Error/);
    assert.match(mobile, /async function handleSubmit\(closeAfter = true\): Promise<boolean>/);
    assert.match(mobile, /onclick=\{\(\) => void guardedClose\(onClose\)\}/);
    assert.doesNotMatch(mobile, /<button type="button" class="b3-button b3-button--cancel" disabled=\{busy\} onclick=\{onClose\}/);
});

test("CT-UX-07+08: 首页 0 联系人空态与待问候口径统一，卡片数字与点击列表同源", () => {
    const dash = read("src/components/dashboard/DashboardView.svelte");
    assert.match(dash, /const reachCards = \$derived\(actions\.filter\(\(card\) => card\.reasons\.some\(\(reason\) => reason\.kind === "stale" \|\| reason\.kind === "followup"\)\)\)/);
    assert.match(dash, /const reachCount = \$derived\(reachCards\.length\)/);
    assert.doesNotMatch(dash, /const reachCount = \$derived\(data\?\.staleTotal \?\? 0\)/);
    assert.match(dash, /openMobileFollowUpList[\s\S]{0,260}if \(data\?\.people === 0\) return;/);
    assert.match(dash, /const pendingIds = reachCards\.map\(\(card\) => card\.person\.itemId\)/);
    assert.match(dash, /disabled=\{data\.ordinaryScopeUnknown \|\| data\.people === 0\}/);
    assert.match(dash, /data\.people === 0 \? text\("dashQuickCardReachEmptyTitle", ""\)/);
    assert.match(dash, /data\.people === 0 \? text\("dashQuickCardReachEmptyFt", ""\)/);
    assert.equal(zh.dashQuickCardReach, "待问候 {n} 人");
    assert.equal(en.dashQuickCardReach, "To greet {n} people");
    assert.equal(zh.dashPendingContactFilter, "待问候");
    assert.equal(zh.dashQuickCardReachEmptyTitle, "还没有联系人");
    assert.equal(zh.dashQuickCardReachEmptyFt, "先新建或导入联系人");

    const people = read("src/components/people/PeopleView.svelte");
    assert.match(people, /text\("peopleFilterPendingContact", ""\)/);
    assert.match(people, /<option value="overdue">\{text\("peopleFilterOverdueOption", ""\)\}<\/option>/);
    assert.equal(zh.peopleFilterPendingContact, "待问候");
    assert.equal(zh.peopleFilterOverdueOption, "待问候（超期未联系）");
    assert.doesNotMatch(people, />待联系</);
});

test("CT-UX-01: 主流程扩容 i18n 词条，zh/en 键与占位符同步且英文无中文", () => {
    const keys = [
        "quickRecordHint", "quickRecordPickPlaceholder", "quickRecordTemplateCall", "quickRecordFactQuote",
        "peopleEmptyNoContactsTitle", "peopleEmptyNoContactsDesc", "peopleEmptyQuickCreate", "peopleEmptyClearFilters",
        "batchBarAria", "batchSelectVisible", "batchSelectFiltered",
        "peopleFilterRelationStatusLabel", "peopleFilterHot", "peopleFilterCooling", "peopleFilterNever",
        "peopleFilterRegionLabel", "peopleFilterRegionPlaceholder",
        "peopleSavedViewsLabel", "peopleSavedViewsEmpty", "peopleSavedViewSave",
        "dashWelcomeStats", "dashBirthdayBannerAria", "dashQuickRecordHint", "dashQuickCardRecordMonth",
        "dashQuickCardContacts", "dashPreMeetingDossierCount", "dashPreMeetingDossierHint", "dashRefreshingUpdate",
        "detailRecordDateLabel", "detailInteractionDateAria", "detailDirectionAria", "detailMoreTitle", "detailMore",
        "orgsOverviewAria", "orgsOverviewActive", "orgsOverviewActiveMembers", "orgsOverviewFormerMembers",
        "orgsLoadingMoreStatus", "orgsLoadMoreFailed", "orgsHasMoreStatus",
    ];
    const params = (value: string) => [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
    for (const key of keys) {
        assert.equal(typeof zh[key], "string", `zh-CN.json 缺少 ${key}`);
        assert.equal(typeof en[key], "string", `en.json 缺少 ${key}`);
        assert.ok(!/[\u4e00-\u9fff]/.test(en[key]), `en.${key} 不应含中文：${en[key]}`);
        assert.deepEqual(params(en[key]), params(zh[key]), `${key} 占位符不一致`);
    }
    assert.equal(translateText(en, "peopleEmptyQuickCreate", "", { name: "Alice" }), "Quick create “Alice”");
    assert.equal(translateText(en, "dashWelcomeStats", "", { people: 3, birthdays: 1, pending: 2 }), "· 3 contacts · 1 birthdays this week · 2 pending");

    const quick = read("src/components/people/QuickRecordDialog.svelte");
    assert.match(quick, /\{text\("quickRecordHint", ""\)\}/);
    assert.match(quick, /placeholder=\{text\("quickRecordPickPlaceholder", ""\)\}/);
    assert.doesNotMatch(quick, /支持按 Ctrl\+Enter 快捷保存/);
    assert.doesNotMatch(quick, /placeholder="选择联系人…"/);

    const people = read("src/components/people/PeopleView.svelte");
    assert.match(people, /aria-label=\{text\("batchBarAria", ""\)\}/);
    assert.match(people, /text\("batchSelectVisible", "", \{ n: visible\.length \}\)/);
    assert.match(people, /text\("batchSelectFiltered", "", \{ n: filtered\.length \}\)/);
    assert.match(people, /text\("peopleEmptyNoContactsTitle", ""\)/);
    assert.match(people, /text\("peopleEmptyQuickCreate", "", \{ name: searchText\.trim\(\) \}\)/);
    assert.doesNotMatch(people, /从新建第一个联系人开始/);
    assert.doesNotMatch(people, /全选本页 \(/);

    const dash = read("src/components/dashboard/DashboardView.svelte");
    assert.match(dash, /text\("dashWelcomeStats", "", \{ people: data\.people, birthdays: data\.birthdaysThisWeek, pending: pendingTodoCount \}\)/);
    assert.match(dash, /text\("dashQuickCardContacts", "", \{ n: data\.people \}\)/);
    assert.doesNotMatch(dash, /· 共 \{data\.people\} 人/);

    const detail = read("src/components/people/PersonDetail.svelte");
    assert.match(detail, /text\("detailRecordDateLabel", ""\)/);
    assert.match(detail, /title=\{text\("detailMoreTitle", ""\)\}/);
    assert.doesNotMatch(detail, /aria-label="更多联系人操作"/);

    const orgs = read("src/components/org/OrgsView.svelte");
    assert.match(orgs, /text\("orgsOverviewActiveMembers", ""\)/);
    assert.match(orgs, /text\("orgsLoadMoreFailed", "", \{ error: organizationLoadError \}\)/);
});

test("CT-UX-05b: QuickRecordDialog 注册 hostCloseChannel.request 并走 guardedClose，卸载清理通道", async () => {
    const ctrl = quickRecordController();
    assert.equal(typeof ctrl.hostCloseChannel.request, "function", "宿主关闭通道必须注册 request");
    assert.equal(typeof ctrl.guardedClose(), "function", "注册的 request 必须复用 guardedClose");

    let cleanClosed = 0;
    ctrl.hostCloseChannel.request!(() => { cleanClosed += 1; });
    await Promise.resolve();
    assert.equal(cleanClosed, 1, "空备注未改动时宿主关闭应放行");

    ctrl.api.setNote("follow up next week");
    let dirtyClosed = 0;
    ctrl.hostCloseChannel.request!(() => { dirtyClosed += 1; });
    await Promise.resolve();
    assert.equal(dirtyClosed, 0, "dirty 时宿主 X/遮罩/Esc 关闭必须被 guardedClose 拦截");
    assert.ok(ctrl.guardInvocations() >= 2, "宿主 request 每次都进入 useCloseGuard 守卫");

    ctrl.api.setNote("");
    ctrl.api.setBusy(true);
    let busyClosed = 0;
    ctrl.hostCloseChannel.request!(() => { busyClosed += 1; });
    await Promise.resolve();
    assert.equal(busyClosed, 0, "保存 busy 时宿主关闭必须被拦截");

    ctrl.dispose();
    assert.equal(ctrl.hostCloseChannel.request, undefined, "组件销毁/effect cleanup 必须清掉 request");
    assert.equal(ctrl.closed.length, 0, "宿主关闭通道不得绕过守卫直接触发 onClose");
});
