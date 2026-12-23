import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

test("CT-UX-04: 紧凑卡片提供可聚焦的详情按钮（键盘可 Tab + Enter 打开）", () => {
    const card = read("src/components/people/PersonCard.svelte");
    const compactStart = card.indexOf("{#if compact}");
    const compactEnd = card.indexOf("<!-- 扁平极简名片");
    const compact = compactStart >= 0 && compactEnd > compactStart ? card.slice(compactStart, compactEnd) : "";
    assert.ok(compact.length > 0);
    assert.match(compact, /<button[^>]*class="[^"]*lvct-person-card__compact-open[^"]*"[^>]*aria-label=\{`查看 \$\{person\.name\} 的详情`\}/, "紧凑分支应有可聚焦详情按钮");
    assert.match(compact, /lvct-person-card__compact-open[^>]*onclick=\{\(event\)[^}]*stopPropagation\(\)[^}]*onOpen\(person\)/, "按钮应阻止冒泡并调用 onOpen");
    assert.match(compact, /<\/button>\s*\{#if privacyMasked/, "隐私显形按钮不得嵌套进详情按钮");
    const scss = read("src/index.scss");
    assert.match(scss, /\.lvct-person-card__compact-open\s*\{[\s\S]*?focus-visible/, "紧凑详情按钮应有 focus-visible 样式");
});

test("CT-UX-06: LvctDialog 支持 initialFocusSelector 并回退首个可聚焦项", () => {
    const dialog = read("src/components/LvctDialog.svelte");
    assert.match(dialog, /initialFocusSelector\?: string/);
    assert.match(dialog, /initialFocusSelector && panel \? panel\.querySelector<HTMLElement>\(initialFocusSelector\)/);
    assert.match(dialog, /preferred[\s\S]{0,300}focusables\(\)\[0\]/);
});

test("CT-UX-06: 新建聚焦姓名、编辑懒加载挂载后自聚焦电话", () => {
    const people = read("src/components/people/PeopleView.svelte");
    assert.match(people, /<LvctDialog title="新建联系人"[^>]*initialFocusSelector="#lvct-contact-name"/);
    const detail = read("src/components/people/PersonDetail.svelte");
    assert.doesNotMatch(detail, /initialFocusSelector="#lvct-person-edit-phone"/, "懒加载子组件不能依赖父窗一次 onMount 查询");
    const edit = read("src/components/people/PersonEditDialog.svelte");
    assert.match(edit, /let phoneInput: HTMLInputElement \| undefined = \$state\(\);/);
    assert.match(edit, /onMount\(\(\) => \{[\s\S]{0,180}phoneInput\?\.focus\(\{ preventScroll: true \}\)/, "PersonEditDialog 挂载后应主动聚焦电话输入");
    assert.match(edit, /id="lvct-person-edit-phone"[^>]*bind:this=\{phoneInput\}[^>]*bind:value=\{draft\.phone\}/);
});

test("CT-UX-06: 新建/编辑普通 Enter 提交、IME 与点击/组合键安全", () => {
    for (const rel of ["src/components/people/AddPersonDialog.svelte", "src/components/people/PersonEditDialog.svelte"]) {
        const src = read(rel);
        const fn = src.match(/function handleKeydown\(event: KeyboardEvent\) \{[\s\S]*?\n    \}/)?.[0] ?? "";
        assert.ok(fn, rel + " handleKeydown");
        assert.match(fn, /event\.isComposing \|\| event\.keyCode === 229/);
        assert.match(fn, /event\.key === "Enter"/);
        assert.match(fn, /HTMLInputElement|isContentEditable|textarea/i);
        assert.match(fn, /void submit\(/);
        assert.match(src, /Ctrl\/⌘\+Enter/, rel + " 应显示 Ctrl/⌘+Enter 保存提示");
    }
});
