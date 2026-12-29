/**
 * topic#182 Wave E3（细节与罗盘一致性）静态契约：
 * 1) PersonDetail 完整档案去掉双套编号，锚点/区块标题统一为简洁中文名，并保留锚点滚动/44px 触控；
 * 2) AddPersonDialog 职业占位改通用日常示例并同步 zh/en；
 * 3) 固定 UI chrome emoji 线性化（纪念日分类/今天、会前谈资），保留用户自填/图标选项/规范路径；
 * 4) OrgsView 常用单位名册按组织 tab 激活懒加载，文档导航回归接触读取计数更干净。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

test("E3-1 完整档案去双套编号：锚点与区块标题统一简洁中文名并修复纪念日分类标签", () => {
    const detail = read("src/components/people/PersonDetail.svelte");
    assert.doesNotMatch(detail, /[①②③④⑤]|CIRCLES|一、个人备注/, "完整档案不得残留两套编号");
    assert.match(detail, /\{ key: "identity", title: "身份与人脉", anchorLabel: "身份与人脉"/);
    assert.match(detail, /\{ key: "memory", title: "偏好要点", anchorLabel: "偏好要点"/);
    assert.match(detail, /\{ key: "social", title: "人情行程", anchorLabel: "人情行程"/);
    assert.match(detail, /\{ key: "assets", title: "文档资产", anchorLabel: "文档资产"/);
    assert.match(detail, />\{text\("c3_personDetailPersonalNotes", "个人备注"\)\}<\/button>/);
    assert.match(detail, /\{#each orderedRecordGroups as grp \(grp\.key\)\}[\s\S]{0,300}\{grp\.anchorLabel\} \(\{grp\.count\}\)<\/button>/);
    assert.match(detail, /\{@render sharedPersonNoteCard\("个人备注", "lvct-detail__person-note"\)\}/);
    assert.match(detail, /\{#snippet recordGroupCard\(grp: RecordGroupMeta\)\}/);
    assert.match(detail, /\{grp\.title\}/);
    assert.match(detail, /ANNIVERSARY_CATEGORY_LABELS\[cat\]\.label/);
    assert.match(detail, /ANNIVERSARY_CATEGORY_LABELS\[anniv\.category\]\.label/);
    assert.doesNotMatch(detail, /ANNIVERSARY_CATEGORY_LABELS\[(?:cat|anniv\.category)\](?!\.label)/, "纪念日分类标签不得直接渲染对象");
    assert.match(detail, /lvct-detail__anchor-pill/);
});

test("E3-2 新建联系人职业占位改通用示例并同步中英 i18n", () => {
    const add = read("src/components/people/AddPersonDialog.svelte");
    assert.match(add, /text\("formOccupationsPlaceholder", "如：产品经理、设计师、自由摄影"\)/);
    assert.doesNotMatch(add, /泥瓦工（主）|电工（会）/);
    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    assert.equal(zh.formOccupationsPlaceholder, "如：产品经理、设计师、自由摄影；多条用顿号或逗号分隔");
    assert.doesNotMatch(zh.formOccupationsPlaceholder, /泥瓦工|电工/);
    assert.match(en.formOccupationsPlaceholder, /product manager, designer, freelance photographer/);
    assert.doesNotMatch(en.formOccupationsPlaceholder, /bricklayer|electrician/i);
});

test("E3-3 固定 UI chrome emoji 线性化并保留用户自填、图标选项与规范路径", () => {
    const anniv = read("src/components/dashboard/AnniversariesHubDialog.svelte");
    assert.doesNotMatch(anniv, /[\u{1F900}-\u{1F9FF}\u{1F300}-\u{1F5FF}\u{1F380}-\u{1F3FF}]/u, "纪念日固定分类/今天不得残留彩色 emoji");
    assert.match(anniv, /Handshake,[\s\S]{0,120}Heart,[\s\S]{0,120}Briefcase,[\s\S]{0,120}Award,[\s\S]{0,120}Calendar,[\s\S]{0,120}PartyPopper/);
    assert.match(anniv, /<CategoryIcon size=\{12\} strokeWidth=\{1\.7\} class="lvct-icon-inline" aria-hidden="true" \/>/);
    assert.match(anniv, /<PartyPopper size=\{12\} strokeWidth=\{1\.7\} class="lvct-icon-inline" aria-hidden="true" \/>\{text\("dashFuToday", "今天"\)\}/);

    const pre = read("src/components/dashboard/PreMeetingHubDialog.svelte");
    assert.doesNotMatch(pre, /📌/);
    assert.match(pre, /import \{[\s\S]{0,260}\bPin\b[\s\S]{0,80}\} from "@lucide\/svelte"/);
    assert.match(pre, /<Pin size=\{12\} strokeWidth=\{1\.7\} class="lvct-icon-inline" aria-hidden="true" \/>\{t\.text\}/, "仅图标线性化，用户谈资文本原样保留");

    const scss = read("src/index.scss");
    assert.match(scss, /\.lvct-icon-inline \{[\s\S]{0,320}fill: none !important;[\s\S]{0,120}stroke: currentColor !important;/);

    // 保留：图标选项 emoji、规范日记/灾备路径与用户数据契约
    const detail = read("src/components/people/PersonDetail.svelte");
    assert.match(detail, /INTERACTION_TYPE_LABELS\[itype\]\.icon/);
    const settings = read("src/components/SettingsView.svelte");
    assert.match(settings, /🐴 小驴记录/);
    assert.match(settings, /\/🐴 小驴生态\/跨机容灾快照中心/);
});

test("E3-5 共享焦点陷阱保持 kit 精确投影，IME 判定迁出为本地工具", () => {
    const focusTrap = read("src/libs/lv-focus-trap.ts");
    assert.doesNotMatch(focusTrap, /export function isImeComposingEvent/);
    assert.match(focusTrap, /^function isImeComposingEvent\(e: KeyboardEvent\): boolean \{/m);
    const ime = read("src/libs/ime.ts");
    assert.match(ime, /export \{ isImeComposing, isImeComposing as isImeComposingEvent \} from "\.\/core\/lv-ime";/);
    const detail = read("src/components/people/PersonDetail.svelte");
    assert.match(detail, /import \{ isImeComposing \} from "\.\.\/\.\.\/libs\/core\/lv-ime";/);
    assert.doesNotMatch(detail, /from "\.\.\/\.\.\/libs\/lv-focus-trap"/);
});

test("E3-4 OrgsView 名册仅在组织 tab 真正激活时加载，文档导航基线更干净", () => {
    const orgs = read("src/components/org/OrgsView.svelte");
    assert.match(orgs, /orgsActive = false/);
    assert.match(orgs, /\$effect\(\(\) => \{\s*revision;\s*void refresh\(\);\s*\}\);/);
    assert.match(orgs, /async function refresh\(\) \{\s*if \(orgsActive\) void loadLightweightRoster\(\);\s*const version = \+\+refreshVersion;/);
    assert.doesNotMatch(orgs, /\$effect\(\(\) => \{\s*revision;\s*if \(!orgsActive\) return;\s*void loadLightweightRoster\(\);\s*\}\);/, "refresh 已统一触发名册读取，不再重复挂独立 effect");
    assert.match(orgs, /orgFacade\.listContacts\.call\(activeOrg\)/);

    const workbench = read("src/components/Workbench.svelte");
    assert.match(workbench, /activateOrgs = false/);
    assert.match(workbench, /let current: ViewId = \$state\(initialView \?\? historyEntry\(\)\?\.view \?\? preferences\.defaultView\)/);
    assert.match(workbench, /let orgsTabActivated = \$state\(Boolean\(activateOrgs\) \|\| current === "orgs"\)/);
    assert.match(workbench, /if \(view === "orgs"\) orgsTabActivated = true;/);
    assert.match(workbench, /orgsActive: orgsTabActivated \|\| current === "orgs"/);

    const root = read("src/components/WorkbenchRoot.svelte");
    assert.match(root, /activateOrgs=\{initialView === "orgs"\}/);

    const script = read("scripts/e2e/ui/document-navigation-regression.js");
    assert.match(script, /组织视图恢复直达先预读一次常用单位名册；导航自身再读取一次/);
    assert.doesNotMatch(script, /组织视图冷挂载不再自动读取常用单位名册/);
    assert.match(script, /state\.contactReads === 2\s*\n\s*&& state\.insightDocs\.join\(\) === state\.personB\.docId/);
});
