import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * IME 合成期守卫契约（R18 全生态专项 / R19 固化为回归保护）：
 * 输入框挂载的 Enter/Escape/Arrow 键盘流必须在 isComposing || keyCode === 229 时
 * 整体让路给输入法，防止拼音候选确认键被误判为提交/导航。
 */
const guard = /(?:e|event)\.isComposing\s*\|\|\s*(?:e|event)\.keyCode === 229/g;
const read = (rel: string): string => readFileSync(resolve(import.meta.dirname, "..", rel), "utf8");
const count = (src: string): number => (src.match(guard) || []).length;

test("IME 守卫: Workbench 全局联系人搜索 Enter 提交让路", () => {
    assert.equal(count(read("src/components/Workbench.svelte")), 1);
});

test("IME 守卫: OrgMultiSelect 合成期整个键盘导航让路 (Escape/Arrow/Enter)", () => {
    assert.equal(count(read("src/components/org/OrgMultiSelect.svelte")), 1);
});

test("IME 守卫: PersonPicker 搜索框候选导航与选中让路", () => {
    assert.equal(count(read("src/components/people/PersonPicker.svelte")), 1);
});

test("IME 守卫: PersonAliases 别名新增让路", () => {
    assert.equal(count(read("src/components/people/PersonAliases.svelte")), 1);
});

test("IME 守卫: RelationshipLabels 关系称谓保存让路", () => {
    assert.equal(count(read("src/components/people/RelationshipLabels.svelte")), 1);
});

test("IME 守卫: OrgManagerDialog 组织重命名与成员操作 Escape 让路 (2 处)", () => {
    assert.equal(count(read("src/components/org/OrgManagerDialog.svelte")), 2);
});

test("IME 守卫: PeopleView 移动端与桌面双搜索框及移动弹层 Escape 让路 (3 处)", () => {
    assert.equal(count(read("src/components/people/PeopleView.svelte")), 3);
});

test("IME 守卫: PersonDetail 十一类输入提交与取消让路 + 统一速记 Composer 让路", () => {
    assert.equal(count(read("src/components/people/PersonDetail.svelte")), 11);
    assert.equal(count(read("src/components/people/QuickRecordComposer.svelte")), 1);
});

test("IME 守卫: 通用 promptDialog 输入回车/Escape 不吞掉输入法选词", () => {
    const source = read("src/libs/confirm-dialog.ts");
    const prompt = source.match(/export function promptDialog\([\s\S]*?(?=\n\/\*\*|\nexport function confirmDialog)/)?.[0];
    assert.ok(prompt);
    assert.match(prompt, /e\.isComposing\s*\|\|\s*e\.keyCode === 229/);
});


test("久未联系行内记一笔：展开后自动聚焦，Enter 记录、Escape 取消且 IME 期间让路", () => {
    const source = read("src/components/dashboard/DashboardView.svelte");
    assert.match(source, /await tick\(\);\s*if \(alive && quickPersonId === person\.itemId\) quickInputEl\?\.focus\(\);/);
    assert.match(source, /bind:this=\{quickInputEl\}[\s\S]*onkeydown=\{\(event\) => handleQuickRecordKeydown\(event, card\.person\)\}/);
    const handler = source.match(/function handleQuickRecordKeydown\([\s\S]*?\n    \}/)?.[0];
    assert.ok(handler);
    assert.match(handler, /event\.isComposing \|\| event\.keyCode === 229/);
    assert.match(handler, /event\.key === "Enter"[\s\S]*recordQuick/);
    assert.match(handler, /event\.key === "Escape"[\s\S]*cancelQuickRecord/);
});
