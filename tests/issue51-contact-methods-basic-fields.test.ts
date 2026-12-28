/**
 * Issue #51 回归：人物卡片【概览】→【联系方式】编辑入口必须提供电话/微信/邮箱等基础联系方式录入，
 * 并与顶部【编辑资料】保持同一份数据源（channels 主条目 ↔ 总表主字段：alignChannelsWithContact / savePersonChannels）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { alignChannelsWithContact } from "../src/domain/person-channels.ts";

const ROOT = resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(resolve(ROOT, rel), "utf8");

test("issue#51：联系方式编辑入口直达完整档案「联系方式」区，基础字段（手机/微信/邮箱）可直接添加", () => {
    const detail = read("src/components/people/PersonDetail.svelte");

    // 概览「联系方式」旁编辑图标不再只切到完整档案顶部，而是调用 openChannelsEditor（激活/定位/空库直接展开手机号表单）。
    assert.match(detail, /class="lvct-detail__icon-toggle" onclick=\{\(\) => void openChannelsEditor\(\)\} title=\{text\("c3_personDetailContactInfo", "联系方式"\)\}/);
    assert.match(detail, /async function openChannelsEditor\(\): Promise<void> \{[\s\S]*?activateModule\("channels"\);[\s\S]*?await selectTab\("records"\);[\s\S]*?await jumpToChannelsSection\(\);[\s\S]*?if \(channels\.length === 0 && !addingChannel && !channelsReadFailed\) \{\s*openAddChannel\("phone"\);/);

    // 联系方式区从「文档资产」折叠组移到完整档案顶部（个人备注之前），不再被 isModuleActive("channels", 0) 隐藏。
    const channelsRenderIdx = detail.indexOf('<div id="lvct-rec-channels"');
    const noteIdx = detail.indexOf("<!-- 个人备注（固定置顶第 1 顺位");
    assert.ok(channelsRenderIdx > 0 && noteIdx > channelsRenderIdx, "联系方式区必须渲染在个人备注之前");
    assert.match(detail, /<div id="lvct-rec-channels" class:lvct-detail__section-pulsed=\{pulsedRecordSection === "channels"\}>\s*\{@render channelsGroupBody\(\)\}/);
    assert.match(detail, /\{#snippet channelsGroupBody\(\)\}\s*<section class="lvct-detail__section lvct-detail__comm-section">/);
    assert.doesNotMatch(detail, /\{#if isModuleActive\("channels", channels\.length\) \|\| addingChannel/, "联系方式区不得再被空库/按需启用条件隐藏");
    assert.doesNotMatch(detail, /\{text\("c3_personDetailContactChannels", "\+ 多维通讯"\)\}/, "文档资产启用条不再保留旧的「+ 多维通讯」入口");

    // 联系方式区顶部提供基础字段快捷录入按钮。
    assert.match(detail, /class="lvct-detail__channel-quick" role="group" aria-label=\{text\("c3_1253_contacts_channelsQuickGroupLabel", "添加基础联系方式"\)\}/);
    assert.match(detail, /onclick=\{\(\) => openAddChannel\("phone"\)\}>\{text\("c3_1253_contacts_channelsQuickPhone", "手机号"\)\}/);
    assert.match(detail, /onclick=\{\(\) => openAddChannel\("wechat"\)\}>\{text\("c3_1253_contacts_channelsQuickWechat", "微信"\)\}/);
    assert.match(detail, /onclick=\{\(\) => openAddChannel\("email"\)\}>\{text\("c3_1253_contacts_channelsQuickEmail", "邮箱"\)\}/);
    assert.match(detail, /channels\.length === 0 && !addingChannel && !channelsReadFailed[\s\S]*?c3_1253_contacts_channelsEmptyHint/);

    // 锚点条新增「联系方式」入口。
    assert.match(detail, /onclick=\{\(\) => void jumpToChannelsSection\(\)\}\s*>\{text\("c3_personDetailContactInfo", "联系方式"\)\}/);

    // 双向一致：顶部【编辑资料】保存的总表字段会经 alignChannelsWithContact 合成主渠道；渠道保存回写主字段到总表。
    const aligned = alignChannelsWithContact(
        { phone: "13800001111", wechat: "wx_basic", email: "basic@example.com" },
        [],
    );
    assert.deepEqual(aligned.map((c) => [c.type, c.value, c.isPrimary]), [
        ["phone", "13800001111", true],
        ["wechat", "wx_basic", true],
        ["email", "basic@example.com", true],
    ]);
    const facade = read("src/services/contact-facade-methods.ts");
    assert.match(facade, /async savePersonChannels\(this: any, personDocId: string, channels: ContactChannel\[\]\): Promise<void> \{[\s\S]*?primaryPhone[\s\S]*?primaryWechat[\s\S]*?primaryEmail[\s\S]*?updateContactFields\(this\.settings, itemId, partialDraft, \{ onlyFields: fieldsToWrite \}\)/);
});

test("issue#51：新增中文/英文词条成对存在", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json"));
    const en = JSON.parse(read("public/i18n/en.json"));
    for (const key of [
        "c3_1253_contacts_channelsQuickGroupLabel",
        "c3_1253_contacts_channelsQuickPhone",
        "c3_1253_contacts_channelsQuickWechat",
        "c3_1253_contacts_channelsQuickEmail",
        "c3_1253_contacts_channelsEmptyHint",
    ]) {
        assert.ok(zh[key] && String(zh[key]).trim(), `zh-CN 缺 ${key}`);
        assert.ok(en[key] && String(en[key]).trim(), `en 缺 ${key}`);
        assert.doesNotMatch(String(en[key]), /[\u4e00-\u9fff]/, `en ${key} 不应含中文`);
    }
    assert.equal(zh.c3_1253_contacts_channelsQuickPhone, "手机号");
    assert.equal(zh.c3_1253_contacts_channelsQuickWechat, "微信");
    assert.equal(zh.c3_1253_contacts_channelsQuickEmail, "邮箱");
});
