/**
 * 2026-12-25 隔离真核走查阻断修复回归：
 * F3 PersonDetail 首屏加载顺序（TDZ）、F1/F2 内联 IAL 规范化/回读比较、
 * F4 文案键、F6 轻量单位清空后不回退旧正文投影、合并回执与累计迁移计数。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { registerHooks } from "node:module";
import ts from "typescript";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    "export default {}; export function fetchPost(route, body, cb){ Promise.resolve().then(() => cb(globalThis.__lvctFixesMock(route, body))).catch((e) => cb({ code: -1, msg: e.message, data: null })); } export function getFrontend(){ return 'desktop'; }",
                ),
            };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});
process.on("exit", () => hooks.deregister());
(globalThis as unknown as { __lvctFixesMock: (route: string, body: Record<string, unknown>) => unknown }).__lvctFixesMock = () => ({ code: 0, msg: "", data: [] });

const { normalizeLuteComparableMarkdown } = await import("../src/api/blocks.ts");

const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;

test("F3 回归：PersonDetail 首屏加载全部位于 $state 声明之后（防止运行期 TDZ ReferenceError）", () => {
    const source = read("src/components/people/PersonDetail.svelte");
    const scriptEnd = source.indexOf("</script>");
    assert.ok(scriptEnd > 0, "PersonDetail 应包含脚本块");
    const script = source.slice(0, scriptEnd);
    const statePattern = /=\s*\$state(?:<[^\n]*?>)?\s*\(/g;
    const stateMatches = [...script.matchAll(statePattern)];
    assert.ok(stateMatches.length > 50, "应识别到全部 $state 声明");
    const lastStateIndex = stateMatches[stateMatches.length - 1].index ?? 0;
    const loaders = [
        "loadInsights", "loadPersonNoteState", "loadKinships", "loadPromises",
        "loadLifecycleStage", "loadScratchpads", "loadSocialPreferences", "loadItineraries", "loadOrigin",
    ];
    for (const loader of loaders) {
        const matches = [...script.matchAll(new RegExp(`^[ \\t]{4}${loader}\\(\\);$`, "gm"))];
        assert.equal(matches.length, 1, `${loader} 顶层首屏调用应恰好出现一次`);
        assert.ok((matches[0].index ?? 0) > lastStateIndex, `${loader} 必须在全部 $state 声明之后调用，否则会触发 TDZ`);
    }
});

test("F1/F2 回归：合法 IAL-only 行按 Lute 落盘语义归一并可收敛，正文里的 IAL 形态文本仍参与比较", () => {
    const expected = [
        "## 📞 通讯与联系方式",
        "",
        "- 📱 **手机号**：13800138000  *(主)*",
        '{: custom-lvct-channel-id="p1"}',
        "",
        "- ✉️ **电子邮箱**：haoran@example.com",
        '{: custom-lvct-channel-id="e1"}',
    ].join("\n");
    const storedAfterLute = [
        "## 📞 通讯与联系方式",
        "",
        "- 📱 **手机号**：13800138000  *(主)*",
        "",
        "- ✉️ **电子邮箱**：haoran@example.com",
    ].join("\n");
    assert.equal(
        normalizeLuteComparableMarkdown(expected),
        normalizeLuteComparableMarkdown(storedAfterLute),
        "模板（含子块 IAL）与 Lute 回读（IAL 被收进块属性）必须归一为同一正文，避免首次写入核验必失败",
    );
    assert.notEqual(
        normalizeLuteComparableMarkdown("正文\n{: 用户原文}"),
        normalizeLuteComparableMarkdown("正文"),
        "非合法 key=\"value\" 的正文 IAL 形态文本不得被忽略",
    );
    assert.notEqual(
        normalizeLuteComparableMarkdown('- 甲\n{: custom-lvct-channel-id="p1"}'),
        normalizeLuteComparableMarkdown('- 乙\n{: custom-lvct-channel-id="p1"}'),
        "去掉 IAL 标记后正文差异仍必须可识别",
    );
});

test("F1/F2 回归：受控区块不得在写入前篡改托管哈希基线（仅同内容早返回路径补记）", () => {
    const docSection = read("src/services/doc-section.ts");
    assert.doesNotMatch(
        docSection,
        /if \(existing\.length === 1 && isSameSectionContent\([^\n]+\)\) return;\s*\n\s*await rememberSameManagedSectionHash/,
        "内容变化写入前不得先写入新哈希基线，否则 writeManagedSectionGuarded 会把正常更新误判为手改",
    );
    // 15 个内容变化写入型同步器都应把补记移入同内容早返回分支。
    assert.ok((docSection.match(/await rememberSameManagedSectionHash\(/g) ?? []).length >= 18);
    const guarded = docSection.slice(docSection.indexOf("async function writeManagedSectionGuarded"), docSection.indexOf("export async function syncPersonProfileDocSectionUnlocked"));
    assert.match(guarded, /const matchesApproved = existing\.length === 1 && Boolean\(options\.approvedExistingHash\)/);
    assert.match(guarded, /actualHash !== options\.approvedExistingHash/);
});

test("F4 回归：common.save 恢复为「保存」，信诺保存按钮使用专用键，双语齐全且无中文串入英文", () => {
    assert.equal(zh["common.save"], "保存");
    assert.equal(en["common.save"], "Save");
    assert.equal(zh["promisesSaveBtn"], "保存信诺");
    assert.equal(en["promisesSaveBtn"], "Save commitment");
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), "zh-CN 与 en 键集合必须 parity");
    assert.ok(!/[\u4e00-\u9fff]/.test(en["promisesSaveBtn"]));
    assert.match(read("src/components/people/detail/PersonRelationsTab.svelte"), /text\("common\.save", "保存"\)/);
    assert.match(read("src/components/people/PersonPromisesLedger.svelte"), /text\("promisesSaveBtn", "保存信诺"\)/);
    assert.doesNotMatch(read("src/components/people/PersonPromisesLedger.svelte"), /text\("common\.save"/);
});

test("F6 回归：轻量单位升级清空后 IAL 为权威事实源，不再回退旧正文投影复活，且清理正文写入不再被基线误拦", () => {
    const lightweight = read("src/services/lightweight-org.ts");
    assert.match(lightweight, /function readLightweightOrgsFromIal[\s\S]{0,700}const present = Object\.prototype\.hasOwnProperty\.call\(attrs, LIGHTWEIGHT_ORGS_ATTR\)/);
    assert.match(lightweight, /if \(fromIal\.present\) return fromIal\.items;/);
    assert.match(lightweight, /const remaining = await writeLightweightOrgsUnlocked\([\s\S]{0,400}return \{[\s\S]{0,200}remaining,/);
    const writeLw = lightweight.slice(lightweight.indexOf("async function writeLightweightOrgsUnlocked"), lightweight.indexOf("export async function savePersonLightweightOrgs"));
    assert.ok((writeLw.match(/invalidateRoster\(\);/g) ?? []).length >= 2, "写入前与返回前都必须失效名册缓存，避免并发刷新把旧轻量项重新缓存");
    const rosterSrc = read("src/services/roster.ts");
    assert.equal((rosterSrc.match(/ial LIKE '%\$\{LIGHTWEIGHT_ORGS_ATTR\}%'[^\n]*\n\s*\{ dedupe: false \}/g) ?? []).length, 2, "名册 IAL 投影查询不得共享写前在途 SQL，避免把旧轻量项重新投影进新名册");
    const docSection = read("src/services/doc-section.ts");
    const lightweightSync = docSection.slice(docSection.indexOf("export async function syncLightweightOrgsDocSectionUnlocked"), docSection.indexOf("export async function syncLightweightOrgsDocSection("));
    assert.match(lightweightSync, /if \(existing\.length === 1 && isSameSectionContent\(existing\[0\]\.markdown, markdown\)\) \{[\s\S]{0,180}rememberSameManagedSectionHash[\s\S]{0,220}return;/);
    assert.ok(lightweightSync.indexOf("writeManagedSectionGuarded") > lightweightSync.indexOf("rememberSameManagedSectionHash") + 100, "writeManagedSectionGuarded 前不得提前写基线哈希");
});

test("F7-F11 UI 收口：批量添加汇总外移、体检分级、提醒姓名、设置按钮不裁切、390 标题与详情操作行", () => {
    const org = read("src/components/org/OrgManagerDialog.svelte");
    const msgPos = org.indexOf("{#if batchActionMessage}");
    const selectedPos = org.indexOf("{#if selectedMemberIds.length > 0}");
    assert.ok(msgPos > 0 && selectedPos > 0 && msgPos < selectedPos, "F7 批量添加/错误汇总必须在选中成员工具栏条件之外渲染");
    const settings = read("src/components/SettingsView.svelte");
    assert.match(settings, /class="lvct-settings__reminder-list"/);
    assert.match(settings, /function reminderPersonName\(/);
    assert.match(settings, /facade\.listContacts\(\)\.catch\(\(\) => \[\]\)/);
    assert.doesNotMatch(settings, /settingsDismissedDocHint/);
    assert.match(settings, /lvct-audit-check--ok=/);
    assert.match(settings, /lvct-audit-check--muted=/);
    assert.match(settings, /lvct-audit-check--warn=/);
    const scss = read("src/index.scss");
    assert.match(scss, /\.lvct-settings__row \{[\s\S]{0,260}flex-wrap: wrap;/);
    assert.match(scss, /\.lvct-settings__row :is\(\.b3-button, button\):not\(:only-child\) \{\s*flex-shrink: 0;\s*max-width: 100%;\s*white-space: nowrap;\s*\}/);
    assert.match(scss, /\.lvct-settings__audit-checks \{[\s\S]{0,900}lvct-audit-check--muted/);
    assert.match(scss, /\.lvct-settings__reminder-list \{/);
    const late = scss.slice(scss.indexOf("行动清单头部：标题独占一行"));
    assert.ok(late.length > 0, "F10 移动密度覆盖块存在");
    assert.match(late, /\.lvct-dash__actions \.lvct-dash__actions-head \{[\s\S]{0,160}flex-direction: column !important;/);
    assert.match(late, /\.lvct-dash__reasons \{[\s\S]{0,120}flex-wrap: wrap;/);
    assert.match(late, /\.lvct-dash__action-row > \.lvct-dash__row-main \{[\s\S]{0,160}flex-wrap: wrap;/);
    assert.match(late, /\.lvct-detail__header-actions\.lvct-detail__hero-actions \{[\s\S]{0,120}?display: flex;[\s\S]{0,80}?flex-wrap: wrap;/);
    assert.match(late, /padding-right: 2px;/);
});

test("合并回执回归：重试累加迁移计数，且成功后自动关闭重复候选弹窗让回执可见", () => {
    const wizard = read("src/components/people/ContactMergeWizard.svelte");
    assert.match(wizard, /function sumMigratedCounts/);
    assert.match(wizard, /priorMigrated/);
    assert.match(wizard, /migrated: sumMigratedCounts\(priorMigrated, error\.migrated as Record<string, number>\)/);
    assert.match(wizard, /migrated: sumMigratedCounts\(priorMigrated, \(error as any\)\.migrated\)/);
    const people = read("src/components/people/PeopleView.svelte");
    const confirmStart = people.indexOf("onConfirm: async ({ primaryDocId, removedSecondaryDocId, plan, priorMigrated }");
    assert.ok(confirmStart > 0, "PeopleView 合并回调应接收 priorMigrated");
    const confirmSlice = people.slice(confirmStart, confirmStart + 2200);
    assert.match(confirmSlice, /Object\.entries\(resultMigrated \?\? \{\}\)/);
    assert.match(confirmSlice, /formatMergeMigrated\(Object\.keys\(migrated\)\.length > 0 \? migrated : null\)/);
    assert.match(confirmSlice, /dupOpen = false;/);
    assert.ok(confirmSlice.indexOf("dupOpen = false;") > confirmSlice.indexOf("mergeReceipt = {"), "回执生成后立即关闭候选弹窗");
});
