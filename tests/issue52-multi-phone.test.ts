/**
 * issue #52：多电话分隔录入与多号码显示回归。
 * - 表单电话框支持顿号/分号/逗号/斜杠等常见分隔符拆分；
 * - 首个号码写总表主电话，其余号码写入多条 phone 渠道（可复用既有条目）；
 * - 新建/编辑/概览入口接线齐全，旧数据（主电话 + 渠道）可回显并保留。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
    normalizePhoneValues,
    phoneValuesFromChannels,
    splitPhoneInput,
    upsertPhoneChannels,
    type ContactChannel,
} from "../src/domain/person-channels.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

test("splitPhoneInput：顿号/中英文分号/逗号/斜杠/竖线/换行拆分并保序去重", () => {
    assert.deepEqual(
        splitPhoneInput("13800138000、13900139000; 13700137000；13600136000, 13500135000，13400134000/13300133000／13200132000|13100131000｜13000130000\n13800138000"),
        ["13800138000", "13900139000", "13700137000", "13600136000", "13500135000", "13400134000", "13300133000", "13200132000", "13100131000", "13000130000"],
    );
    // 不拆空格、加号与连字符（号码内部格式保留，空白归一）
    assert.deepEqual(splitPhoneInput("  138 0013 8000 , +86-21-5555-6666 "), ["138 0013 8000", "+86-21-5555-6666"]);
    assert.deepEqual(splitPhoneInput(""), []);
    assert.deepEqual(splitPhoneInput("  、 ; ； / "), []);
    assert.deepEqual(splitPhoneInput("13800138000"), ["13800138000"]);
    assert.deepEqual(normalizePhoneValues([" 138 ", "", "138", "139"]), ["138", "139"]);
});

test("phoneValuesFromChannels：以电话渠道顺序回显全部号码，兼容主电话回退与旧版分隔串", () => {
    const channels: ContactChannel[] = [
        { id: "w1", type: "wechat", label: "微信", value: "wx_demo" },
        { id: "p1", type: "phone", label: "手机", value: "13800138000", isPrimary: true },
        { id: "a1", type: "address", label: "公司地址", value: "上海市浦东新区" },
        { id: "p2", type: "phone", label: "备用号码", value: "13900139000" },
    ];
    assert.deepEqual(phoneValuesFromChannels(channels, "13800138000"), ["13800138000", "13900139000"]);
    // 回退主电话可包含旧版多号文本或尚未写入渠道的号码
    assert.deepEqual(phoneValuesFromChannels(channels, "13700137000 / 13900139000"), ["13700137000", "13900139000", "13800138000"]);
    assert.deepEqual(phoneValuesFromChannels([], "13800138000；13900139000"), ["13800138000", "13900139000"]);
    assert.deepEqual(phoneValuesFromChannels(undefined, ""), []);
});

test("upsertPhoneChannels：首个为主电话、其余为普通电话渠道；复用同号码渠道并保留非电话条目", () => {
    const before: ContactChannel[] = [
        { id: "w1", type: "wechat", label: "微信", value: "wx_demo", createdAt: 1 },
        { id: "p1", type: "phone", label: "手机", value: "13800138000", isPrimary: true, createdAt: 2 },
        { id: "a1", type: "address", label: "公司地址", value: "上海市浦东新区", createdAt: 3 },
        { id: "p2", type: "phone", label: "备用号码", value: "13900139000", createdAt: 4 },
    ];
    const next = upsertPhoneChannels(before, ["13900139000", "13800138000", "13700137000", "13700137000", " "]);
    assert.deepEqual(next.map((c) => c.type), ["wechat", "phone", "phone", "phone", "address"]);
    assert.deepEqual(next.filter((c) => c.type === "phone").map((c) => [c.value, c.isPrimary === true, c.label, c.id]), [
        ["13900139000", true, "备用号码", "p2"],
        ["13800138000", false, "手机", "p1"],
        ["13700137000", false, "备用号码", next.filter((c) => c.type === "phone")[2].id],
    ]);
    assert.equal(next.filter((c) => c.type === "phone")[2].id.startsWith("chan-"), true);
    const wechat = next.find((c) => c.id === "w1") as ContactChannel;
    const address = next.find((c) => c.id === "a1") as ContactChannel;
    assert.equal(wechat.value, "wx_demo");
    assert.equal(address.value, "上海市浦东新区");
    assert.equal(Boolean(address.isPrimary), false);

    // 相同号码列表不改动 id/标签/创建时间/主次（电话渠道归拢到首个电话槽位）
    const same = upsertPhoneChannels(before, ["13800138000", "13900139000"]);
    assert.deepEqual(same.filter((c) => c.type === "phone").map((c) => [c.id, c.value, c.isPrimary === true, c.label, c.createdAt]), [
        ["p1", "13800138000", true, "手机", 2],
        ["p2", "13900139000", false, "备用号码", 4],
    ]);
    assert.deepEqual(same.filter((c) => c.type !== "phone").map((c) => c.id), ["w1", "a1"]);

    // 清空全部电话：只移除 phone 渠道，其余条目顺序不变
    assert.deepEqual(upsertPhoneChannels(before, []).map((c) => c.id), ["w1", "a1"]);

    // 原无电话渠道：新号码前置，首个 isPrimary
    const fresh = upsertPhoneChannels([{ id: "w1", type: "wechat", label: "微信", value: "wx_demo" }], ["13800138000", "13900139000"]);
    assert.deepEqual(fresh.map((c) => [c.type, c.isPrimary === true]), [["phone", true], ["phone", false], ["wechat", false]]);
    assert.equal(fresh[0].label, "手机");
    assert.equal(fresh[1].label, "备用号码");
});

test("新建联系人接线：电话框拆分主号 + 扩展 phoneValues，由 onSaveExtended 写入多电话渠道", () => {
    const add = read("src/components/people/AddPersonDialog.svelte");
    assert.match(add, /import \{ splitPhoneInput \} from "\.\.\/\.\.\/domain\/person-channels";/);
    assert.match(add, /const phoneValues = splitPhoneInput\(draft\.phone\);/);
    assert.match(add, /const saveMultiPhones = Boolean\(onSaveExtended\) && phoneValues\.length > 1;/);
    assert.match(add, /phone: phoneValues\[0\] \?\? "", tags/);
    assert.match(add, /\.\.\.\(saveMultiPhones \? \{ phoneValues \} : \{\}\),/);
    assert.match(add, /createContact\(settings, contactDraft, \{/);
    assert.match(add, /placeholder=\{text\("c3_1253_contacts_phoneMultiPlaceholder", "多个号码用顿号或分号分隔"\)\}/);

    const workbench = read("src/components/Workbench.svelte");
    assert.match(workbench, /import \{ upsertAddressChannel, upsertPhoneChannels \} from "\.\.\/domain\/person-channels";/);
    assert.match(workbench, /details\.phoneValues[\s\S]{0,260}upsertPhoneChannels\(currentChannels, details\.phoneValues\)/);
    const coordinator = read("src/panels/ui-coordinator.ts");
    assert.match(coordinator, /import \{ upsertAddressChannel, upsertPhoneChannels \} from "\.\.\/domain\/person-channels";/);
    assert.match(coordinator, /details\.phoneValues[\s\S]{0,280}upsertPhoneChannels\(currentChannels, details\.phoneValues\)/);

    const createType = read("src/domain/contact-create.ts");
    assert.match(createType, /phoneValues\?: string\[\];/);
});

test("编辑联系人接线：回显全部号码、总表只写主号、渠道按输入对齐并纳入关闭守卫", () => {
    const edit = read("src/components/people/PersonEditDialog.svelte");
    assert.match(edit, /import \{ phoneValuesFromChannels, splitPhoneInput, upsertAddressChannel, upsertPhoneChannels, type ContactChannel \} from "\.\.\/\.\.\/domain\/person-channels";/);
    assert.match(edit, /const openedPhoneValues = untrack\(\(\) => phoneValuesFromChannels\(person\.channels, person\.phone\)\);/);
    assert.match(edit, /const openedPhoneText = untrack\(\(\) => openedPhoneValues\.join\("、"\) \|\| person\.phone\);/);
    assert.match(edit, /let basePhoneValues: string\[\] = \$state<string\[\]>\(untrack\(\(\) => \[\.\.\.openedPhoneValues\]\)\);/);
    assert.match(edit, /const phoneChannelsDirty = \$derived\.by\(\(\) => JSON\.stringify\(splitPhoneInput\(draft\.phone\)\) !== JSON\.stringify\(basePhoneValues\)\);/);
    assert.match(edit, /const values = phoneValuesFromChannels\(loaded, person\.phone\);[\s\S]{0,500}basePhoneValues = values;/);
    assert.match(edit, /const next = \{ \.\.\.draft, phone: phoneValues\[0\] \?\? "", tags \};/);
    assert.match(edit, /if \(phoneChannelsDirty\) nextChannels = upsertPhoneChannels\(nextChannels, phoneValues\);/);
    assert.match(edit, /await onSaveChannels\(target\.docId, nextChannels\);[\s\S]{0,300}basePhoneValues = \[\.\.\.phoneValues\];/);
    assert.match(edit, /dirty: \(\) => baseDraftDirty\(\) \|\| profileDirty \|\| locationsDirty \|\| addressDirty \|\| phoneChannelsDirty \|\| lightweightDirty/);
    assert.match(edit, /placeholder=\{text\("c3_1253_contacts_phoneMultiPlaceholder", "多个号码用顿号或分号分隔"\)\}/);
});

test("多电话占位提示中英词条齐备且键集一致", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
    const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
    assert.equal(zh.c3_1253_contacts_phoneMultiPlaceholder, "多个号码用顿号或分号分隔");
    assert.match(en.c3_1253_contacts_phoneMultiPlaceholder, /multiple numbers/i);
    assert.equal(Object.keys(zh).length, Object.keys(en).length);
});
