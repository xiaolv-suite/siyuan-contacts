/**
 * W5-B2 路径 C 第三轮：contacts 主包 ↔ chunks/libs.js 共享 lv-ai-gate（canonical sharedSlots）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { CONTACTS_AI_GATE_SHARED_SLOT } from "../src/libs/shared-kit-shared-slot.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

test("槽名遵循 plugin.<repo>.<lib>，主包 index.ts 启动时同步写入 canonical sharedSlots（无新增字符串全局键）", () => {
    assert.equal(CONTACTS_AI_GATE_SHARED_SLOT, "plugin.siyuan-contacts.lv-ai-gate");
    const config = readFileSync(path.join(ROOT, "vite.config.ts"), "utf8");
    const slotFile = readFileSync(path.join(ROOT, "src/libs/shared-kit-shared-slot.ts"), "utf8");
    const shareFile = readFileSync(path.join(ROOT, "src/libs/shared-kit-shell-share.ts"), "utf8");
    const indexSrc = readFileSync(path.join(ROOT, "src/index.ts"), "utf8");

    assert.ok(slotFile.includes(`"${CONTACTS_AI_GATE_SHARED_SLOT}"`));
    assert.ok(config.includes(CONTACTS_AI_GATE_SHARED_SLOT));
    assert.ok(config.includes("externalizeContactsSharedKitSlots"));
    for (const name of ["LvAiPolicyBlockedError", "assertLvAiChannelAllowed", "isLvPluginSharedKeyAllowed", "resolveLvAiDestinationLabel"]) {
        assert.ok(shareFile.includes(name), `share 注册表缺少 ${name}`);
        assert.ok(config.includes(name), `libs 代理导出列表缺少 ${name}`);
    }
    assert.ok(shareFile.includes("writeSharedSlot"));
    assert.equal(/__LV_[A-Z0-9_]+__/.test(shareFile), false, "共享槽写入器不得新增 __LV_*__ 全局");
    assert.equal(/window\.__/.test(shareFile), false, "共享槽写入器不得新增 window 字符串全局键");
    assert.ok(indexSrc.includes('import "./libs/shared-kit-shell-share"'));
    assert.ok(
        indexSrc.indexOf('import "./libs/shared-kit-shell-share"') < indexSrc.indexOf("class LvContactsPlugin"),
        "共享槽写入必须在主包插件类定义/实例化前静态导入",
    );
});

test("主包写入后 canonical 槽位可读到 libs 实际消费的 4 个值导出", async () => {
    const { peekSharedSlot } = await import("../src/libs/core/lv-shared-slots.ts");
    await import("../src/libs/shared-kit-shell-share.ts");
    const gate = peekSharedSlot<Record<string, unknown>>(
        globalThis as unknown as Record<string | symbol, any>,
        CONTACTS_AI_GATE_SHARED_SLOT,
    );
    assert.ok(gate && typeof gate === "object", "主包启动后 slot 必须存在");
    for (const name of ["LvAiPolicyBlockedError", "assertLvAiChannelAllowed", "isLvPluginSharedKeyAllowed", "resolveLvAiDestinationLabel"]) {
        assert.notEqual(gate[name], undefined, `slot 缺少 ${name}`);
    }
});

test("构建产物：libs.js 不再内联 lv-ai-gate，改为读取共享槽；主包保留唯一实现并写槽", () => {
    const dist = path.join(ROOT, "dist");
    const libsPath = path.join(dist, "chunks/libs.js");
    if (!existsSync(libsPath)) return;
    const libs = readFileSync(libsPath, "utf8");
    const index = readFileSync(path.join(dist, "index.js"), "utf8");
    const gateUniqueMarker = "打卡 管家 人脉 拾遗 闪卡 考试 常用 雷切";
    assert.ok(index.includes(gateUniqueMarker), "主包应保留唯一一份 lv-ai-gate 实现");
    assert.ok(index.includes(CONTACTS_AI_GATE_SHARED_SLOT), "主包应写入 canonical 槽名");
    assert.ok(libs.includes(CONTACTS_AI_GATE_SHARED_SLOT), "libs.js 应读取 canonical 槽名");
    assert.equal(libs.includes(gateUniqueMarker), false, "libs.js 不得再内联 lv-ai-gate 实现");
});
