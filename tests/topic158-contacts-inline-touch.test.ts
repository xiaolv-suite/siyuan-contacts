import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("topic#158 人脉：3 处 inline 触控 <44px 已移出模板，粗指针/窄屏由作用域 CSS 兜底 44px", () => {
    const kinship = read("src/components/people/FamilyKinshipTree.svelte");
    const settings = read("src/components/SettingsView.svelte");
    const scss = read("src/index.scss");

    // 模板不再内联 height/min-height <44px（避免绕过 coarse 44px 规则）
    const noteInput = kinship.match(/<input[\s\S]*?class="b3-text-field"[\s\S]*?\/>/);
    assert.ok(noteInput, "亲属备忘输入框应存在");
    assert.doesNotMatch(noteInput![0], /style="[^"]*(?:^|;)\s*(?:min-)?height:\s*\d+px/);
    const editButton = kinship.match(/<button[\s\S]*?class="lvct-kinship-tree__edit[\s\S]*?>/);
    assert.ok(editButton, "亲属备忘编辑按钮应存在");
    assert.doesNotMatch(editButton![0], /style="[^"]*(?:^|;)\s*(?:min-)?height:\s*\d+px/);
    const developerSummary = settings.match(/<summary[^>]*style="cursor: pointer;[^>]*>/);
    assert.ok(developerSummary, "设置页开发者信息 summary 应存在");
    assert.doesNotMatch(developerSummary![0], /(?:min-)?height:/);

    // 桌面保持原紧凑尺寸，≤640px / coarse 下 44px 触控
    assert.match(scss, /&__note-editor\s*\{[\s\S]*?\.b3-text-field\s*\{[^}]*height:\s*24px;[\s\S]*?@media \(max-width: 640px\), \(pointer: coarse\)\s*\{\s*\.b3-text-field\s*\{[^}]*height:\s*44px;[^}]*min-height:\s*44px;/);
    assert.match(scss, /&__card &__edit\s*\{[\s\S]*?padding:\s*0 3px;[\s\S]*?min-height:\s*20px;[\s\S]*?@media \(max-width: 640px\), \(pointer: coarse\)\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;[^}]*height:\s*44px;/);
    assert.match(scss, /\.lvct-settings__developer-info > summary\s*\{[\s\S]*?min-height:\s*32px;[\s\S]*?@media \(max-width: 640px\), \(pointer: coarse\)\s*\{[^}]*min-height:\s*44px;/);
});

test("topic#158 人脉：死样式 .lvct-channel-action-btn 已删除且全仓无引用", () => {
    const scss = read("src/index.scss");
    assert.doesNotMatch(scss, /\.lvct-channel-action-btn\b/);
    const files: string[] = [];
    const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (/\.(svelte|scss|ts|js)$/.test(entry.name)) files.push(full);
        }
    };
    walk(path.join(ROOT, "src"));
    const hits = files.filter((file) => fs.readFileSync(file, "utf8").includes("lvct-channel-action-btn"));
    assert.deepEqual(hits, [], `仍有 .lvct-channel-action-btn 引用：${hits.join(", ")}`);
});
