import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { translateText } from "../src/domain/translation.ts";

const root = resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");
const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;

test("CT-UX-05: 统一速记 Composer dirty 关闭走 useCloseGuard 三选一，保存中禁关、空备注 Esc 直关", () => {
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /import \{ checkCloseGuardItem, useCloseGuard \} from "\.\.\/close-guard"/);
    assert.match(composer, /const isDirty = \(\) => !interactionRecorded && \(note\.trim\(\)\.length > 0 \|\| type !== \(defaultType \|\| "meeting"\) \|\| date !== todayStr \|\| Boolean\(direction\) \|\| saveAsFact\)/);
    assert.match(composer, /const guardedClose = useCloseGuard\(guardItem\)/);
    assert.match(composer, /save: async \(\) => \{[\s\S]*?const ok = await save\(false\);[\s\S]*?if \(!ok\) throw new Error/);
    assert.match(composer, /export async function save\(closeAfter = true\): Promise<boolean>/);
    assert.match(composer, /if \(closeAfter && result\.closeAfter !== false\) onClose\?\.\(\)/);
    assert.match(composer, /event\.key === "Escape"[\s\S]{0,160}void guardedClose\(onClose\)/);
    assert.match(composer, /onclick=\{\(\) => void guardedClose\(onClose \?\? \(\(\) => \{\}\)\)\}/);
    assert.match(composer, /onclick=\{\(\) => void save\(\)\}/);
    assert.match(composer, /busy: \(\) => busy/);
    assert.doesNotMatch(composer, /onclick=\{onClose\}/);

    const quick = read("src/components/people/QuickRecordDialog.svelte");
    assert.match(quick, /import QuickRecordComposer/);
    assert.match(quick, /onSave=\{handleComposerSave\}/);
    const mobile = read("src/components/dashboard/MobileQuickRecordModal.svelte");
    assert.match(mobile, /import QuickRecordComposer/);
    assert.match(mobile, /onSave=\{handleComposerSave\}/);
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

    const quick = read("src/components/people/QuickRecordComposer.svelte");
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
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /text\("detailRecordDateLabel", ""\)/);
    assert.match(composer, /text\("detailInteractionDateAria", ""\)/);
    assert.match(composer, /text\("detailDirectionAria", ""\)/);
    assert.match(detail, /title=\{text\("detailMoreTitle", ""\)\}/);
    assert.doesNotMatch(detail, /aria-label="更多联系人操作"/);

    const orgs = read("src/components/org/OrgsView.svelte");
    assert.match(orgs, /text\("orgsOverviewActiveMembers", ""\)/);
    assert.match(orgs, /text\("orgsLoadMoreFailed", "", \{ error: organizationLoadError \}\)/);
});

test("CT-UX-05b: QuickRecordComposer 注册 hostCloseChannel.request 并走 guardedClose，卸载清理通道", () => {
    const composer = read("src/components/people/QuickRecordComposer.svelte");
    assert.match(composer, /\$effect\(\(\) => \{[\s\S]{0,160}if \(!hostCloseChannel\) return;[\s\S]{0,200}hostCloseChannel\.request = request;[\s\S]{0,200}hostCloseChannel\.request = undefined;/);
    assert.match(composer, /const request = \(close: \(\) => void\) => \{ void guardedClose\(close\); \};/);
    const quick = read("src/components/people/QuickRecordDialog.svelte");
    assert.match(quick, /\{hostCloseChannel\}/);
});
