/**
 * topic#195 第四步（12.55）：新建/编辑备注下方「从备注提炼要点（可选）」。
 * 复用 extractFactsFromText 生成候选，默认不勾选，逐项勾选并确认后才写入；
 * 未确认/取消零写入，不自动修改其他字段；关闭守卫、并发基线与失败重试可回归。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

test("topic#195 ④ 共用提炼组件：只提取候选，默认全不勾选，确认才调用写入，取消/未确认零写入", () => {
    const extractor = read("src/components/people/NoteFactExtractor.svelte");
    const helper = read("src/domain/note-fact-extract.ts");
    assert.match(helper, /import \{ extractFactsFromText \} from "\.\/fact-extraction\.ts";/);
    assert.match(helper, /export function extractNoteFactCandidates[\s\S]{0,400}extractFactsFromText\(trimmed, dateStr\)/);
    assert.match(extractor, /import \{ extractNoteFactCandidates, normalizeSelectedNoteFacts \} from "\.\.\/\.\.\/domain\/note-fact-extract";/);
    assert.match(extractor, /text\("c3_1255_contacts_noteExtractTrigger", "从备注提炼要点（可选）"\)/);
    // 点击后才提取候选；不要在任何 reactive 语句 / onMount 中自动提取。
    assert.equal((extractor.match(/extractNoteFactCandidates\(/g) ?? []).length, 1, "仅点击提炼按钮时才生成候选");
    assert.match(extractor, /function handleExtract\(\): void \{[\s\S]{0,900}selectedIds = \{\};/);
    assert.match(extractor, /function handleExtract\(\): void \{[\s\S]{0,600}noCandidates = true;[\s\S]{0,120}return;/);
    // 确认后才调用 onConfirm；取消只清空候选。
    assert.equal((extractor.match(/onConfirm\(/g) ?? []).length, 1, "onConfirm 只能在确认写入路径调用一次");
    assert.match(extractor, /async function handleConfirm\(\): Promise<void> \{[\s\S]{0,500}if \(toWrite\.length === 0\) return;[\s\S]{0,240}await onConfirm\(toWrite\)/);
    assert.match(extractor, /function handleCancel\(\): void \{[\s\S]{0,120}resetPreview\(\);[\s\S]{0,120}confirmedCount = 0;/);
    const cancelBody = extractor.slice(extractor.indexOf("function handleCancel()"), extractor.indexOf("async function handleConfirm()"));
    assert.equal(cancelBody.includes("onConfirm"), false, "取消提炼不得触发写入");
    // 失败保留候选和勾选并显示重试；写入中回报 busy；备注变化使旧预览失效。
    assert.match(extractor, /catch \(err\) \{\s*if \(alive\) error = requestErrorMessage\(err\);\s*\} finally \{\s*saving = false;\s*onBusyChange\?\.\(false\);/);
    assert.match(extractor, /text\("c3_1255_contacts_noteExtractRetry", "重试写入"\)/);
    assert.match(extractor, /onBusyChange\?\.\(true\)/);
    assert.match(extractor, /\$effect\(\(\) => \{[\s\S]{0,500}if \(trimmed === lastObservedNote\) return;[\s\S]{0,300}candidates = \[\];/);
    // 不自动写其他字段：组件内没有任何单位/生日/关系写入回调或接口调用。
    for (const forbidden of ["savePersonNote", "savePersonOccupations", "savePersonLocations", "saveRelationship", "onUpdatePerson"]) {
        assert.equal(extractor.includes(forbidden), false, `提炼组件不应触及其他字段：${forbidden}`);
    }
});

test("topic#195 ④ 新建联系人：备注下方入口，确认后仅暂存勾选要点并随创建携带，改备注清空暂存", () => {
    const add = read("src/components/people/AddPersonDialog.svelte");
    const noteStart = add.indexOf('class="lvct-form__item lvct-add-person__note"');
    const optionalStart = add.indexOf('class="lvct-form__optional"');
    assert.ok(noteStart > 0 && noteStart < optionalStart, "备注区位于核心区且仍在更多资料之前");
    const noteBlock = add.slice(noteStart, optionalStart);
    assert.match(noteBlock, /<label class="lvct-add-person__note-field">[\s\S]{0,160}text\("c3_1254_contacts_noteLabel", "备注（想到什么写什么）"\)[\s\S]{0,420}bind:value=\{note\}/);
    assert.match(noteBlock, /<\/label>\s*<NoteFactExtractor[\s\S]{0,220}\{i18n\}[\s\S]{0,120}note=\{note\}[\s\S]{0,120}mode="staged"[\s\S]{0,200}onConfirm=\{\(facts\) => \{ noteFacts = facts\.map\(\(fact\) => \(\{ \.\.\.fact \}\)\); \}\}/);
    assert.match(add, /let noteFacts: PersonFactItem\[\] = \$state\(\[\]\);/);
    assert.match(add, /\$effect\(\(\) => \{\s*const next = note\.trim\(\);[\s\S]{0,280}if \(next === lastNoteForFacts\) return;[\s\S]{0,120}noteFacts = \[\];/);
    assert.match(add, /\.\.\.\(noteFacts\.length \? \{ noteFacts: noteFacts\.map\(\(fact\) => \(\{ \.\.\.fact \}\)\) \} : \{\}\) \};/);
    assert.match(add, /busy: \(\) => running \|\| creatingOrganization \|\| extraLoading \|\| Boolean\(removingOrganization\) \|\| removingOrgEntryKey !== null \|\| noteExtractBusy,/);
    assert.match(add, /dirty: \(\) => !saved && \([\s\S]{0,700}note\.trim\(\) \|\| noteFacts\.length/);
    assert.match(add, /c3_1255_contacts_noteExtractStagedGuard/);
    assert.match(add, /if \(running \|\| creatingOrganization \|\| extraLoading \|\| removingOrganization \|\| noteExtractBusy\) return;/);
});

test("topic#195 ④ 编辑资料：备注下方入口，确认时原子合并既有事实、不覆盖不重复，写入期间纳入关闭守卫与并发基线", () => {
    const edit = read("src/components/people/PersonEditDialog.svelte");
    const noteStart = edit.indexOf('class="lvct-form__item lvct-person-edit__note"');
    const moreStart = edit.indexOf('class="lvct-person-edit__accordion lvct-person-edit__more"');
    assert.ok(noteStart > 0 && moreStart > noteStart, "备注区位于编辑资料核心区");
    const coreNote = edit.slice(noteStart, moreStart);
    assert.match(coreNote, /<\/label>\s*\{#if noteFactExtractSupported\}\s*<div class="lvct-person-edit__note-extract">\s*<NoteFactExtractor[\s\S]{0,220}note=\{noteDraft\}[\s\S]{0,100}mode="immediate"[\s\S]{0,180}onConfirm=\{commitNoteExtractedFacts\}[\s\S]{0,160}onBusyChange=\{\(busy\) => \{ noteExtractBusy = busy; \}\}/);
    assert.match(edit, /const noteFactExtractSupported = untrack\(\(\) => typeof onUpdatePersonFacts === "function" \|\| \(typeof onSavePersonFacts === "function" && typeof onLoadPersonFacts === "function"\)\);/);
    assert.match(edit, /async function commitNoteExtractedFacts\(selected: readonly PersonFactItem\[\]\): Promise<void> \{[\s\S]{0,520}onUpdatePersonFacts\(person\.docId, \(current\) => mergeFactsWithoutDuplicates\(current, selected\)\)/);
    assert.match(edit, /else if \(typeof onSavePersonFacts === "function" && typeof onLoadPersonFacts === "function"\) \{\s*const current = await onLoadPersonFacts\(person\.docId\);\s*await onSavePersonFacts\(person\.docId, mergeFactsWithoutDuplicates\(current, selected\)\);/);
    assert.match(edit, /busy: \(\) => running \|\| profileBusy \|\| profileLoading \|\| creatingOrganization \|\| noteExtractBusy,/);
    assert.match(edit, /async function persistAll\(\): Promise<void> \{\s*if \(noteExtractBusy\) throw new Error\(text\("c3_1255_contacts_noteExtractBusy"/);
    assert.match(edit, /async function submit\(\) \{\s*if \(running \|\| noteExtractBusy\) return;/);
    assert.match(edit, /disabled=\{running \|\| noteLoading \|\| noteLoadFailed \|\| noteExtractBusy\}/);
    assert.match(edit, /disabled=\{running \|\| noteExtractBusy\}>\{text\("formCancel", "取消"\)\}/);
    assert.match(edit, /commitNoteExtractedFacts\(selected: [\s\S]{0,1200}if \(alive\) onSaved\(\);/);
});

test("topic#195 ④ 完整档案个人备注编辑态 + 新建/编辑接线：共用同一入口与原子合并链路", () => {
    const detail = read("src/components/people/PersonDetail.svelte");
    const noteCard = read("src/components/people/PersonNoteCard.svelte");
    assert.match(noteCard, /import \{ tick, type Snippet \} from "svelte";/);
    assert.match(noteCard, /editorBelow\?: Snippet;/);
    assert.match(noteCard, /\{#if editorBelow\}\s*<div class="lvct-person-note-card__editor-below">\{@render editorBelow\(\)\}<\/div>\s*\{\/if\}/);
    assert.match(detail, /import NoteFactExtractor from "\.\/NoteFactExtractor\.svelte";/);
    assert.match(detail, /import \{ mergeFactsWithoutDuplicates \} from "\.\.\/\.\.\/domain\/note-fact-extract";/);
    assert.match(detail, /\{#snippet noteFactExtractor\(\)\}[\s\S]{0,400}<NoteFactExtractor[\s\S]{0,220}note=\{personNoteDraft\}[\s\S]{0,120}mode="immediate"[\s\S]{0,220}onConfirm=\{commitPersonNoteExtractedFacts\}/);
    assert.match(detail, /async function commitPersonNoteExtractedFacts\(selected: readonly PersonFactItem\[\]\): Promise<void> \{[\s\S]{0,560}commitFactsUpdate\(targetDocId, \(currentFacts\) => mergeFactsWithoutDuplicates\(currentFacts, selected\)\)/);
    assert.match(detail, /editorBelow=\{noteFactExtractor\}/);
    assert.match(detail, /busy: \(\) => busy \|\| deleting \|\| personNoteSaving \|\| personNoteLegacyBusy \|\| noteExtractBusy \|\| followUpBusy \|\| cadenceSaving,/);
    // 编辑资料弹窗入口透传事实读写。
    const editProps = detail.slice(detail.indexOf('name="person-edit"'), detail.indexOf("</LvctDialog>", detail.indexOf('name="person-edit"')));
    for (const prop of ["onLoadPersonFacts,", "onSavePersonFacts,", "onUpdatePersonFacts,"]) {
        assert.ok(editProps.includes(prop), `PersonDetail 编辑资料入口缺少 ${prop}`);
    }
    const coordinator = read("src/panels/ui-coordinator.ts");
    assert.match(coordinator, /onLoadPersonFacts: this\.loadPersonFacts \? \(docId: string\) => this\.loadPersonFacts\(docId\) : undefined,/);
    assert.match(coordinator, /onSavePersonFacts: this\.savePersonFacts \? \(docId: string, items: any\) => this\.savePersonFacts\(docId, items\) : undefined,/);
    assert.match(coordinator, /onUpdatePersonFacts: this\.updatePersonFacts \? \(docId: string, mutator: any\) => this\.updatePersonFacts\(docId, mutator\) : undefined,/);
    // 新建联系人 onSaveExtended 与协调器把确认的 noteFacts 合入事实，保留既有事实并去重。
    for (const file of ["src/components/Workbench.svelte", "src/panels/ui-coordinator.ts"]) {
        const source = read(file);
        assert.match(source, /mergeFactsWithoutDuplicates/);
        assert.match(source, /noteFactsToSave/);
        assert.match(source, /noteFactsToSave\.length/);
    }
    assert.match(read("src/domain/contact-create.ts"), /noteFacts\?: import\("\.\/doc-section"\)\.PersonFactItem\[\];/);
});

test("topic#195 ④ 新增文案中英齐备并连续追加在 c3_1255 profile 键之后", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), "中英词表键集必须一致");
    const added = Object.keys(zh).filter((key) => key.startsWith("c3_1255_contacts_noteExtract") || key.startsWith("c3_1255_contacts_factCategory"));
    assert.ok(added.length >= 20, "应新增备注提炼与要点分类文案键");
    for (const key of added) {
        assert.ok(zh[key]?.trim().length > 0, `zh 缺 ${key}`);
        assert.ok(en[key]?.trim().length > 0, `en 缺 ${key}`);
        assert.equal(/[\u3400-\u9fff]/.test(en[key]), false, `en.${key} 含中文`);
        assert.equal(/\{[^}]+\}/g.test(en[key]), /\{[^}]+\}/g.test(zh[key]), `en.${key} 占位符应与中文一致`);
    }
    assert.equal(zh.c3_1255_contacts_noteExtractTrigger, "从备注提炼要点（可选）");
    assert.equal(zh.c3_1255_contacts_noteExtractCancel, "取消提炼");
    assert.equal(zh.c3_1255_contacts_noteExtractRetry, "重试写入");
    const zhKeys = Object.keys(zh);
    const enKeys = Object.keys(en);
    const profileTail = "c3_1255_contacts_profileMoreHint";
    const zhAfter = zhKeys.slice(zhKeys.indexOf(profileTail) + 1);
    const enAfter = enKeys.slice(enKeys.indexOf(profileTail) + 1);
    assert.deepEqual(zhAfter.slice(0, added.length), added, "④ 新增键应连续追加在中文词表末尾");
    assert.deepEqual(enAfter.slice(0, added.length), added, "④ 新增键应连续追加在英文词表末尾");
    assert.ok(zhAfter.slice(added.length).every((key) => key.startsWith("c3_") || key.startsWith("demoPeople") || key.startsWith("sandbox")), "其后允许后续波次继续追加 c3_ 键");
    assert.ok(enAfter.slice(added.length).every((key) => key.startsWith("c3_") || key.startsWith("demoPeople") || key.startsWith("sandbox")), "其后允许后续波次继续追加 c3_ 键");
});
