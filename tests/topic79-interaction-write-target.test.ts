import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { normalizeSettings } from "../src/domain/model.ts";
import { resolveInteractionWritePlan } from "../src/domain/interaction-write-target.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const baseSettings = {
    schemaVersion: 1,
    notebookId: "20261006000000-book001",
    notebookName: "人脉",
    hostDocId: "20261006000000-host001",
    dbBlockId: "20261006000000-table01",
    avId: "20261006000000-av00001",
    initializedAt: "2026-10-06",
    fieldMap: { birthday: "key1" },
};

test("topic#79 三态落点：diary 写日记+SQL、profile 只写静态区、off 两处都不写", () => {
    assert.deepEqual(resolveInteractionWritePlan("diary"), { daily: true, doc: "sql" });
    assert.deepEqual(resolveInteractionWritePlan("profile"), { daily: false, doc: "static" });
    assert.deepEqual(resolveInteractionWritePlan("off"), { daily: false, doc: null });
    // 旧数据未写字段时默认 diary
    assert.deepEqual(resolveInteractionWritePlan(undefined), { daily: true, doc: "sql" });
    // source=diary 只跳过日记，仍保留人物文档 SQL 汇总
    assert.deepEqual(resolveInteractionWritePlan("diary", { source: "diary" }), { daily: false, doc: "sql" });
    // 显式 skipDocSync 不影响日记，仅取消文档落点
    assert.deepEqual(resolveInteractionWritePlan("diary", { skipDocSync: true }), { daily: true, doc: null });
});

test("settings 归一：非法/缺失 target 默认 diary，合法三态保留，可选字段不丢", async () => {
    assert.equal(normalizeSettings(baseSettings)?.interactionWriteTarget, undefined);
    const profile = normalizeSettings({ ...baseSettings, interactionWriteTarget: "profile", checkinItemId: "item-1", rootPath: "/03-小驴人脉" });
    assert.equal(profile?.interactionWriteTarget, "profile");
    assert.equal(profile?.checkinItemId, "item-1");
    assert.equal(profile?.rootPath, "/03-小驴人脉");
    assert.equal(normalizeSettings({ ...baseSettings, interactionWriteTarget: "bogus" })?.interactionWriteTarget, undefined);
    assert.match(read("src/services/interaction-write-target.ts"), /\.\.\.current, interactionWriteTarget: nextTarget/);
    assert.match(read("src/domain/settings-repair.ts"), /interactionWriteTarget === "profile"/);

    // 真实落盘：只改 target，保留 checkinItemId/rootPath；非法值归一到 diary。
    const memory = new Map<string, unknown>();
    const plugin = {
        async loadData(key: string) { return memory.has(key) ? structuredClone(memory.get(key)) : null; },
        async saveData(key: string, value: unknown) { memory.set(key, structuredClone(value)); },
    } as never;
    memory.set("contacts-settings.json", { ...baseSettings, interactionWriteTarget: "profile", checkinItemId: "item-1", rootPath: "/03-小驴人脉" });
    const { saveInteractionWriteTarget } = await import("../src/services/interaction-write-target.ts");
    const saved = await saveInteractionWriteTarget(plugin, "off");
    assert.equal(saved.interactionWriteTarget, "off");
    assert.equal(saved.checkinItemId, "item-1");
    assert.equal(saved.rootPath, "/03-小驴人脉");
    assert.equal((memory.get("contacts-settings.json") as { interactionWriteTarget?: string }).interactionWriteTarget, "off");
    const normalized = await saveInteractionWriteTarget(plugin, "bogus" as never);
    assert.equal(normalized.interactionWriteTarget, "diary");
});

test("profile 静态区从插件 store 渲染，不写 SQL 嵌入块；off 不触发文档同步", () => {
    const docSection = read("src/services/doc-section.ts");
    assert.match(docSection, /configuredMode === "static"/);
    assert.match(docSection, /interactionSectionMarkdown\(events\)/);
    assert.match(docSection, /event\.personDocId === personDocId && !tombstones\.has\(event\.id\)/);
    assert.match(docSection, /second\.occurredAt - first\.occurredAt/);

    const facade = read("src/services/contact-facade-methods.ts");
    assert.match(facade, /const writePlan = resolveInteractionWritePlan\(writeTarget, options\)/);
    assert.match(facade, /if \(writePlan\.daily && this\.settings\?\.notebookId\)/);
    assert.match(facade, /const docMode = writePlan\.doc;/);
    assert.match(facade, /mode: docMode/);
});

test("编辑互动改期同样遵守写入三态，不得凭空补写日记", () => {
    const facade = read("src/services/contact-facade-methods.ts");
    const start = facade.indexOf("async amendInteraction(");
    const end = facade.indexOf("async syncPersonDocument(", start);
    assert.ok(start > 0 && end > start, "amendInteraction 实现应可定位");
    const amend = facade.slice(start, end);
    assert.match(amend, /resolveInteractionWritePlan\(this\.settings\?\.interactionWriteTarget \?\? "diary"\)/);
    assert.match(amend, /if \(writePlan\.daily\)/);
    assert.match(amend, /if \(writePlan\.doc\)/);
    assert.match(amend, /mode: writePlan\.doc/);
});

test("设置页：三项行为/适用/风险/落点 + 默认标注 + 二次确认 + 迁移指南", () => {
    const settings = read("src/components/SettingsView.svelte");
    assert.match(settings, /value: "diary" as const/);
    assert.match(settings, /value: "profile" as const/);
    assert.match(settings, /value: "off" as const/);
    assert.match(settings, /只影响新记录，旧记录不迁移/);
    assert.match(settings, /推荐 \/ 当前行为/);
    assert.match(settings, /迁移指南：升级、切换、回滚与检查/);
    assert.match(settings, /删除日记文档不会自动删除插件 store 或档案静态区/);
    assert.match(settings, /off 模式务必同时备份插件数据与联系人文档/);
    assert.match(settings, /facade\.setInteractionWriteTarget\(target\)/);
});

test("真实入口：快捷记录弹窗复用三态计划，日报勾选不能覆盖 profile/off", () => {
    const quick = read("src/components/people/QuickRecordDialog.svelte");
    assert.match(quick, /import \{ resolveInteractionWritePlan \}/);
    assert.match(quick, /const writePlan = resolveInteractionWritePlan\(pluginSettings\?\.interactionWriteTarget \?\? "diary"/);
    assert.match(quick, /const wantDiary = writePlan\.daily && syncToDailyNote && Boolean\(pluginSettings\?\.notebookId\)/);
    assert.match(quick, /if \(writePlan\.doc\) \{[\s\S]*?mode: writePlan\.doc/);
    assert.match(quick, /ensureEmbed: writePlan\.doc === "sql"/);

    const panel = read("src/panels/person-panel.ts");
    assert.match(panel, /QuickRecordDialog/, "该弹窗仍是已接线的生产入口");
});

test("profile 空 store：已有受控区块必须继续走空内容删除，不能保留陈旧 SQL/静态块", () => {
    const docSection = read("src/services/doc-section.ts");
    assert.match(docSection, /if \(!markdown && existing\.length === 0\) return;/);
    assert.match(docSection, /writeManagedSectionGuarded\(plugin, personDocId, INTERACTIONS_SECTION_ATTR, "往来记录", markdown, existing\)/);
});

test("数据契约与 facade 契约同步声明互动写入三态", () => {
    const contract = read("docs/DATA-CONTRACT.md");
    assert.match(contract, /interactionWriteTarget/);
    assert.match(contract, /diary/);
    assert.match(contract, /profile/);
    assert.match(contract, /off/);
    assert.match(read("src/types.ts"), /setInteractionWriteTarget\?\(target: "diary" \| "profile" \| "off"\)/);
});

