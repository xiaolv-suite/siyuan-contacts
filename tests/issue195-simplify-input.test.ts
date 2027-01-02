/**
 * topic#195 第一步（12.54）：新建/编辑首屏精简与编辑资料分层去重。
 * 只调整默认可见性与入口层级：不改 schema、不删字段、不迁移旧数据。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

test("topic#195 新建联系人：首屏只留姓名/电话/微信/邮箱/分组与备注，其余字段收进默认折叠的「更多资料（可选）」", () => {
    const add = read("src/components/people/AddPersonDialog.svelte");
    const fieldset = add.slice(add.indexOf('<fieldset class="lvct-form__fields"'), add.indexOf("</fieldset>"));
    for (const label of ['text("formName", "姓名")', 'text("formPhone", "电话")', 'text("formWechat", "微信")', 'text("formEmail", "邮箱")', 'text("formGroup", "分组")']) {
        assert.ok(fieldset.includes(label), `首屏核心区缺少 ${label}`);
    }
    for (const moved of ['text("formWebsite", "网站")', 'text("formBirthday", "生日")', 'text("formTagsLabel"', 'text("formUnit"', 'text("formOccupations"', 'text("formAliasesLabel"', 'text("formRelationLabel"']) {
        assert.equal(fieldset.includes(moved), false, `${moved} 不应继续留在新建首屏核心 fieldset`);
    }
    const noteIndex = add.indexOf('class="lvct-form__item lvct-add-person__note"');
    const fieldsetEnd = add.indexOf("</fieldset>");
    const optionalIndex = add.indexOf('class="lvct-form__optional"');
    assert.ok(noteIndex > fieldsetEnd && noteIndex < optionalIndex, "备注应位于核心区且不被基础 fieldset 锁定，创建失败后可继续补写");
    assert.match(add, /maxlength="5000" bind:value=\{note\}/);
    assert.match(add, /c3_1254_contacts_noteLabel/);
    assert.match(add, /text\("c3_1254_contacts_moreToggle", "更多资料（可选）"\)/);
    assert.match(add, /text\("c3_1254_contacts_moreCollapse", "收起更多资料"\)/);
    assert.match(add, /id="lvct-contact-extra-body"/);
    assert.match(add, /aria-controls=\{extraOpen \? "lvct-contact-extra-body" : undefined\}/);
    const moreBody = add.slice(add.indexOf('id="lvct-contact-extra-body"'), add.indexOf("{#if createdPerson}"));
    for (const grouped of ['text("c3_1254_contacts_groupOrg", "单位与组织")', 'text("c3_1254_contacts_groupCareer", "职业与特长")', 'text("c3_1254_contacts_groupBirthdayRegion", "生日、地区与网站")', 'text("c3_1254_contacts_groupRelation", "关系与称呼")', 'text("c3_1254_contacts_groupTags", "标签")']) {
        assert.ok(moreBody.includes(grouped), `更多资料缺少分组：${grouped}`);
    }
    for (const moved of ['text("formOccupations"', 'text("formUnit"', 'text("formBirthday", "生日")', 'text("formWebsite", "网站")', 'text("formTagsLabel"', 'text("formAliasesLabel"', 'text("formRelationLabel"', '<RegionPicker kind="resident"', '<AmapAddressAssist']) {
        assert.ok(moreBody.includes(moved), `更多资料缺少已收纳字段：${moved}`);
    }
    // 组织经历仍只有一个区块，且速填单位不再重复列出已选组织。
    assert.equal((add.match(/aria-label=\{text\("formOrgGroup", "单位与组织经历"\)\}/g) ?? []).length, 1);
    assert.match(add, /formalOrgs=\{quickOrgFormalCandidates\}/);
    assert.match(add, /const quickOrgFormalCandidates = \$derived\(orgCandidates\.filter\(\(org\) => !selectedOrgDocIds\.includes\(org\.docId\)\)\)/);
});

test("topic#195 编辑资料：核心区为姓名只读/电话/微信/邮箱/备注/分组/标签，单位与关系合并进单个默认折叠的更多资料", () => {
    const edit = read("src/components/people/PersonEditDialog.svelte");
    const coreStart = edit.indexOf('class="lvct-person-edit__core"');
    const moreStart = edit.indexOf('<details class="lvct-person-edit__accordion lvct-person-edit__more"');
    assert.ok(coreStart > 0 && moreStart > coreStart, "编辑资料应区分核心区与折叠区");
    const core = edit.slice(coreStart, moreStart);
    for (const part of ['text("formName", "姓名")', 'class="lvct-person-edit__name-value"', 'id="lvct-person-edit-phone"', 'text("formWechat", "微信")', 'text("formEmail", "邮箱")', 'text("formGroup", "分组")', 'class="lvct-form__item lvct-person-edit__tags"', 'class="lvct-form__item lvct-person-edit__note"', 'bind:value={noteDraft}']) {
        assert.ok(core.includes(part), `编辑核心区缺少：${part}`);
    }
    for (const moved of ['value={draft.birthday}', 'bind:value={draft.website}', 'bind:value={addressDraft}', '<RegionPicker', '<OrgComboBox', '<OrgMultiSelect', 'bind:value={relationshipDraft}']) {
        assert.equal(core.includes(moved), false, `编辑核心区不应继续直接包含：${moved}`);
    }
    assert.equal((edit.match(/class="lvct-person-edit__accordion lvct-person-edit__more"/g) ?? []).length, 1, "编辑资料只应保留一个更多资料折叠入口");
    assert.equal(edit.includes("lvct-person-edit__accordion\" open={locationsDirty"), false, "地区与网站不再单独折叠");
    assert.equal(edit.includes("open={orgDrafts.length > 0 || Boolean(profileError)"), false, "组织归属不再单独折叠");
    const more = edit.slice(moreStart, edit.indexOf("{#if errorText}"));
    for (const grouped of ['id="lvct-person-edit-unit-title"', 'class="lvct-person-edit__quick-org"', '<OrgMultiSelect', 'id="lvct-person-edit-relation-title"', 'id="lvct-person-edit-region-title"', 'value={draft.birthday}', 'bind:value={draft.website}', '<RegionPicker']) {
        assert.ok(more.includes(grouped), `更多资料缺少统一收纳内容：${grouped}`);
    }
    assert.ok(more.indexOf('bind:this={profileSection}') < more.indexOf('value={draft.birthday}'), "单位与组织应排在更多资料首位");
    assert.match(edit, /\{#if profileSupported\}/);
    assert.match(edit, /\{#if !person\.isSelf && onLoadRelationshipLabels && onSaveRelationshipLabels\}/);
    // 同源备注：读取、保存、关闭守卫与失败重试都纳入编辑事务。
    assert.match(edit, /onLoadPersonNote\?: \(personDocId: string\) => Promise<string>;/);
    assert.match(edit, /onSavePersonNote\?: \(personDocId: string, note: string, expected\?: string\) => Promise<string>;/);
    assert.match(edit, /if \(noteSupported\) void startPersonNoteLoad\(\);/);
    assert.match(edit, /if \(profileDirty\) \{\s*await saveProfileEditor\(\);\s*if \(profileError\) throw new Error\(profileError\);\s*\}\s*if \(noteDirty\) await savePersonNoteDraft\(\);\s*if \(lightweightDirty\)/);
    assert.match(edit, /if \(noteDirty\) await savePersonNoteDraft\(\);\s*if \(alive\) onClose\(\);/);
    assert.match(edit, /dirty: \(\) => baseDraftDirty\(\) \|\| profileDirty \|\| locationsDirty \|\| addressDirty \|\| phoneChannelsDirty \|\| lightweightDirty \|\| noteDirty/);
    assert.match(edit, /if \(issue\.field === "birthday"\) moreOpen = true;/);
    assert.match(edit, /profileError = requestErrorMessage\(error\);\s*moreOpen = true;/);
    // 单位候选不重复列出已有当前归属、待保存经历或归档组织。
    assert.match(edit, /const quickOrgFormalCandidates = \$derived\.by\(\(\) => orgCandidates\.filter\(\(org\) => \{[\s\S]{0,260}if \(activeOrgIds\.has\(org\.docId\)\) return false;[\s\S]{0,160}if \(orgDrafts\.some\(\(entry\) => entry\.orgDocId === org\.docId\)\) return false;/);
});

test("topic#195 接线：PersonDetail 与 ui-coordinator 的编辑资料入口都把备注读取/保存传入编辑弹窗", () => {
    const detail = read("src/components/people/PersonDetail.svelte");
    const editDialogProps = detail.slice(detail.indexOf('name="person-edit"'), detail.indexOf("</LvctDialog>", detail.indexOf('name="person-edit"')));
    assert.match(editDialogProps, /onLoadPersonNote,/);
    assert.match(editDialogProps, /onSavePersonNote,/);
    assert.match(editDialogProps, /void loadPersonNoteState\(true\);/);
    const coordinator = read("src/panels/ui-coordinator.ts");
    assert.match(coordinator, /onLoadPersonNote:\s*this\.loadPersonNote\s*\?\s*\(docId: string\) => this\.loadPersonNote\(docId\)\s*:\s*undefined,/);
    assert.match(coordinator, /onSavePersonNote:\s*this\.savePersonNote\s*\?\s*\(docId: string, note: string, expected\?: string\) => this\.savePersonNote\(docId, note, expected\)\s*:\s*undefined,/);
});

test("topic#195 新增文案：中英词条齐全、英文无中文，并连续追加在词表末尾", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), "中英词表键集必须一致");
    const added = Object.keys(zh).filter((key) => key.startsWith("c3_1254_contacts_"));
    assert.ok(added.length >= 20, "应新增足够的新建/编辑精简文案键");
    for (const key of added) {
        assert.ok(zh[key]?.trim().length > 0, `zh 缺 ${key}`);
        assert.ok(en[key]?.trim().length > 0, `en 缺 ${key}`);
        assert.equal(/[\u3400-\u9fff]/.test(en[key]), false, `en.${key} 含中文`);
    }
    assert.equal(zh.c3_1254_contacts_moreToggle, "更多资料（可选）");
    assert.equal(zh.c3_1254_contacts_noteLabel, "备注（想到什么写什么）");
    const zhKeys = Object.keys(zh);
    const enKeys = Object.keys(en);
    const anchor = "c3_1253_contacts_phoneMultiPlaceholder";
    const zhAdded = zhKeys.filter((key) => key.startsWith("c3_1254_contacts_"));
    const enAdded = enKeys.filter((key) => key.startsWith("c3_1254_contacts_"));
    assert.deepEqual(zhKeys.slice(zhKeys.indexOf(anchor) + 1, zhKeys.indexOf(anchor) + 1 + zhAdded.length), zhAdded, "c3_1254 键应连续追加在中文词表末尾（其后允许后续波次继续追加）");
    assert.deepEqual(enKeys.slice(enKeys.indexOf(anchor) + 1, enKeys.indexOf(anchor) + 1 + enAdded.length), enAdded, "c3_1254 键应连续追加在英文词表末尾（其后允许后续波次继续追加）");
    const c31255Added = Object.keys(zh).filter((key) => key.startsWith("c3_1255_contacts_"));
    const simplifyAfter = zhKeys.slice(zhKeys.indexOf(anchor) + 1 + zhAdded.length);
    assert.deepEqual(simplifyAfter.slice(0, c31255Added.length), c31255Added, "后续波次键只应追加在 c3_1254 之后");
    assert.ok(simplifyAfter.slice(c31255Added.length).every((key) => key.startsWith("c3_") || key.startsWith("demoPeople") || key.startsWith("sandbox")), "c3_1254 之后仍只允许后续波次 c3_ 键");
});
