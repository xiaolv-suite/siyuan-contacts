/**
 * 人脉反馈 2：「拖入解析」提示层卡死修复回归
 * - 状态机：拖入/子元素移动/离开/放下/dragend/主动关闭（Esc/空白/按钮）后状态正确；
 * - 浮层控制器：300 档 surfaceStack 压栈与幂等弹栈、焦点陷阱释放、下一轮任务回焦且尊重其他控件；
 * - 组件与样式契约：可交互遮罩、关闭按钮 >=44px、焦点陷阱、既有 lv-z 令牌、无全局污染。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
    dismissPeopleDropHint,
    initialPeopleDropHintState,
    isDragRelatedTargetInside,
    peopleDropHintEnd,
    peopleDropHintEnter,
    peopleDropHintLeave,
} from "../src/domain/people-drop-hint.ts";
import { attachPeopleDropHintLayer, type DropHintSurfaceHandle } from "../src/components/people/people-drop-hint-layer.ts";

const root = resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

test("状态机：外部拖入显示，子元素间 enter/leave 计数不闪烁，全部离开后复位", () => {
    let s = initialPeopleDropHintState();
    assert.equal(s.visible, false);
    s = peopleDropHintEnter(s);
    assert.deepEqual({ dragging: s.dragging, depth: s.depth, visible: s.visible, dismissed: s.dismissed }, { dragging: true, depth: 1, visible: true, dismissed: false });
    // 指针进入子元素（提示卡、列表行等）：depth 2 仍显示
    s = peopleDropHintEnter(s);
    assert.equal(s.depth, 2);
    assert.equal(s.visible, true);
    // 离开子元素回到根：depth 1 仍显示（旧实现会在拖动到子元素时误判/卡死）
    s = peopleDropHintLeave(s);
    assert.equal(s.depth, 1);
    assert.equal(s.visible, true);
    // 离开整个视图：复位
    s = peopleDropHintLeave(s);
    assert.deepEqual(s, initialPeopleDropHintState());
    // 多余 leave 不出现负深度
    assert.deepEqual(peopleDropHintLeave(s), initialPeopleDropHintState());
});

test("状态机：放下/dragend/窗口失焦彻底结束本次拖拽并复位", () => {
    for (const end of [peopleDropHintEnd]) {
        let s = peopleDropHintEnter(peopleDropHintEnter(initialPeopleDropHintState()));
        assert.equal(s.visible, true);
        s = end(s);
        assert.deepEqual(s, initialPeopleDropHintState());
        // 新一次拖入重新显示
        assert.equal(peopleDropHintEnter(s).visible, true);
    }
});

test("状态机：Esc/点空白/关闭按钮主动关闭后，同一拖拽会话不再弹回；下次拖拽可正常显示", () => {
    for (const reason of ["escape", "backdrop", "close-button"] as const) {
        let s = peopleDropHintEnter(initialPeopleDropHintState());
        s = dismissPeopleDropHint(s);
        assert.equal(s.visible, false, `${reason} 必须关闭提示层`);
        assert.equal(s.dismissed, true);
        // 拖拽仍在继续：同一会话里的子元素 enter/dragover 不应把提示层弹回来
        s = peopleDropHintEnter(s);
        assert.equal(s.visible, false, `${reason} 关闭后同一会话不得重开`);
        assert.equal(s.depth, 2);
        s = peopleDropHintLeave(s);
        s = peopleDropHintLeave(s);
        assert.deepEqual(s, initialPeopleDropHintState(), "离开全部元素后会话复位");
        // 离开后再拖入是全新会话，应正常显示
        assert.equal(peopleDropHintEnter(s).visible, true);
    }
});

test("状态机：重复关闭幂等，未显示时 dismiss 不改变状态", () => {
    const idle = initialPeopleDropHintState();
    assert.equal(dismissPeopleDropHint(idle), idle, "未显示时关闭保持原状态");
    const shown = peopleDropHintEnter(idle);
    const closed = dismissPeopleDropHint(shown);
    assert.equal(dismissPeopleDropHint(closed), closed, "重复关闭幂等");
});

test("状态机：isDragRelatedTargetInside 仅当 relatedTarget 仍在根内返回 true，异常安全降级", () => {
    const inside = {};
    const rootEl = { contains: (node: unknown) => node === inside };
    assert.equal(isDragRelatedTargetInside(rootEl, inside), true);
    assert.equal(isDragRelatedTargetInside(rootEl, {}), false);
    assert.equal(isDragRelatedTargetInside(rootEl, null), false);
    assert.equal(isDragRelatedTargetInside(null, inside), false);
    assert.equal(isDragRelatedTargetInside({ contains: () => { throw new Error("x"); } }, inside), false);
});

function makeLayerHarness(overrides: Partial<Parameters<typeof attachPeopleDropHintLayer>[0]> = {}) {
    const handles: DropHintSurfaceHandle[] = [];
    const stats = { released: 0, activated: 0, popped: 0, dismissReasons: [] as string[], scheduled: [] as Array<() => void>, focused: 0 };
    let activeAfterClose: { focus(): void } | null = null;
    const previous = { focus() { stats.focused += 1; }, isConnected: true };
    const layer = attachPeopleDropHintLayer({
        surfaceId: "test-drop-hint",
        surfaceStack: {
            push(handle) {
                handles.push(handle);
                return () => { stats.popped += 1; };
            },
        },
        activateTrap: () => {
            stats.activated += 1;
            return () => { stats.released += 1; };
        },
        onDismiss: (reason) => { stats.dismissReasons.push(reason); },
        getPreviousActive: () => previous,
        schedule: (fn) => { stats.scheduled.push(fn); },
        getActiveElement: () => activeAfterClose,
        isBody: (el) => el === null,
        ...overrides,
    });
    return { layer, handles, stats, previous, setActiveAfterClose: (el: { focus(): void } | null) => { activeAfterClose = el; } };
}

test("浮层控制器：挂载压入 300 档 dialog modal 层；ESC（surfaceStack dismiss）关闭并释放陷阱、弹栈、通知、下轮回焦", () => {
    const h = makeLayerHarness();
    assert.equal(h.handles.length, 1);
    const handle = h.handles[0]!;
    assert.equal(handle.id, "test-drop-hint");
    assert.equal(handle.type, "dialog");
    assert.equal(handle.layer, "modal");
    assert.equal(handle.priority, 300);
    assert.equal(h.stats.activated, 1);
    assert.equal(handle.dismiss(), true, "ESC dismiss 必须 return true");
    assert.equal(h.stats.released, 1, "释放焦点陷阱");
    assert.equal(h.stats.popped, 1, "幂等 pop 自己那层");
    assert.deepEqual(h.stats.dismissReasons, ["escape"]);
    assert.equal(h.stats.focused, 0, "回焦必须等下一轮任务（浏览器默认聚焦结束）");
    for (const fn of h.stats.scheduled) fn();
    assert.equal(h.stats.focused, 1, "下轮任务把焦点归还打开前元素");
    // 重复 Esc/dismiss 幂等
    assert.equal(h.layer.dismiss(), false);
    assert.equal(handle.dismiss(), true, "surface handle 仍按约定返回 true，但内部已结算不再重复副作用");
    assert.equal(h.stats.released, 1);
    assert.equal(h.stats.popped, 1);
    assert.equal(h.stats.dismissReasons.length, 1);
});

test("浮层控制器：点遮罩空白与关闭按钮走同一幂等关闭路径", () => {
    for (const reason of ["backdrop", "close-button"] as const) {
        const h = makeLayerHarness();
        const closed = h.handles[0]!.dismiss();
        assert.equal(closed, true);
        assert.equal(h.layer.dismiss(reason), false, "已关闭再点无效");
        assert.deepEqual(h.stats.dismissReasons, ["escape"], "surfaceStack dismiss 为 Esc 路径");
    }
    const h2 = makeLayerHarness();
    assert.equal(h2.layer.dismiss("backdrop"), true);
    assert.deepEqual(h2.stats.dismissReasons, ["backdrop"]);
    assert.equal(h2.stats.popped, 1);
    assert.equal(h2.stats.released, 1);
    // Svelte 收到 onDismiss 后会立即卸载组件（dispose）：已排队的回焦不得被卸载吞掉
    h2.layer.dispose();
    for (const fn of h2.stats.scheduled) fn();
    assert.equal(h2.stats.focused, 1);
});

test("浮层控制器：关闭后若浏览器/用户已聚焦另一个控件则尊重它，不把焦点抢回", () => {
    const h = makeLayerHarness();
    const other = { focus() { h.stats.focused += 100; } };
    h.setActiveAfterClose(other);
    h.layer.dismiss("backdrop");
    for (const fn of h.stats.scheduled) fn();
    assert.equal(h.stats.focused, 0, "焦点已在别的控件，不得拉回");
});

test("浮层控制器：因拖拽结束卸载（dispose）只清理陷阱与层，不触发 onDismiss、不回焦", () => {
    const h = makeLayerHarness();
    h.layer.dispose();
    assert.equal(h.stats.released, 1);
    assert.equal(h.stats.popped, 1);
    assert.deepEqual(h.stats.dismissReasons, [], "drop/dragend 结束不是用户关闭");
    assert.equal(h.stats.scheduled.length, 0, "卸载不调度回焦，避免与后续建档弹窗抢焦点");
    assert.equal(h.layer.dismiss("backdrop"), false);
    h.layer.dispose();
    assert.equal(h.stats.released, 1);
    assert.equal(h.stats.popped, 1);
});

test("组件接线：PeopleDropHint 可交互关闭、焦点陷阱、300 档 surfaceStack、关闭按钮与文案", () => {
    const hint = read("src/components/people/PeopleDropHint.svelte");
    assert.match(hint, /attachPeopleDropHintLayer\(/);
    assert.match(hint, /lvSurfaceStack\.push\(handle\)/);
    assert.match(hint, /createFocusTrap\(panel,/);
    assert.match(hint, /trap\.release\(\)/);
    assert.match(hint, /role="dialog"/);
    assert.match(hint, /aria-modal="true"/);
    assert.match(hint, /aria-labelledby="lvct-people-drop-title"/);
    assert.match(hint, /aria-describedby="lvct-people-drop-desc"/);
    assert.match(hint, /class="lvct-people__drop-close"/);
    assert.match(hint, /aria-label=\{text\("peopleDropHintCloseLabel", "关闭拖入解析提示"\)\}/);
    assert.match(hint, /onclick=\{\(event\) => \{[\s\S]*?onBlank && startedOnBlank[\s\S]*?dismiss\("backdrop"\)/);
    assert.match(hint, /onclick=\{\(\) => dismiss\("close-button"\)\}/);
    assert.match(hint, /text\("peopleDropHintTitle", "释放以解析录入联系人"\)/);
    assert.match(hint, /text\("peopleDropHintDesc", "将思源笔记中的段落、人员资料或名片文字拖入，即可智能解析并建档"\)/);
    assert.match(hint, /text\("peopleDropHintDismiss", "知道了"\)/);
    assert.doesNotMatch(hint, />[^<{]*[\u4e00-\u9fff][^<{]*</, "可见文本节点不得残留裸中文");
    assert.match(hint, /pointer-events|drop-close/);
    // 控制器常量：优先级 300 且 Esc dismiss 返回 true
    const layer = read("src/components/people/people-drop-hint-layer.ts");
    assert.match(layer, /priority: 300/);
    assert.match(layer, /dismiss: \(\) => \{[\s\S]*?dismiss\("escape"\);[\s\S]*?return true;/);
});

test("PeopleView 接线：dragenter/leave 深度计数，drop/dragend/blur 收口，旧卡死条件已删除", () => {
    const view = read("src/components/people/PeopleView.svelte");
    assert.match(view, /import PeopleDropHint from "\.\/PeopleDropHint\.svelte"/);
    assert.match(view, /ondragenter=\{\(e\) => \{ e\.preventDefault\(\); dropHintState = peopleDropHintEnter\(dropHintState\); \}\}/);
    assert.match(view, /ondragover=\{\(e\) => \{ e\.preventDefault\(\); \}\}/);
    assert.match(view, /ondragleave=\{\(\) => \{ dropHintState = peopleDropHintLeave\(dropHintState\); \}\}/);
    assert.match(view, /ondragend=\{\(\) => \(dropHintState = peopleDropHintEnd\(dropHintState\)\)\}/);
    assert.match(view, /onblur=\{\(\) => \(dropHintState = peopleDropHintEnd\(dropHintState\)\)\}/);
    assert.match(view, /ondrop=\{\(e\) => \{[\s\S]*?dropHintState = peopleDropHintEnd\(dropHintState\)/);
    assert.match(view, /\{#if dropHintState\.visible\}\s*<PeopleDropHint \{i18n\} onDismiss=\{\(\) => \(dropHintState = dismissPeopleDropHint\(dropHintState\)\)\} \/>/);
    assert.doesNotMatch(view, /isDraggingOver/, "旧布尔拖拽状态已替换为深度计数状态机");
    assert.doesNotMatch(view, /e\.currentTarget === e\.target/, "旧 dragleave 卡死条件必须删除");
});

test("样式契约：遮罩可交互、使用既有 lv-z 令牌、关闭目标 >=44px、文本 >=12px、深色自适应走 token", () => {
    const scss = read("src/index.scss");
    const start = scss.indexOf(".lvct-people {");
    assert.ok(start > 0);
    const block = scss.slice(start, start + 4600);
    assert.match(block, /&__drop-overlay\s*\{[\s\S]*?position: absolute;[\s\S]*?z-index: var\(--lv-z-quick, 1095\);/);
    assert.match(block, /&__drop-overlay\s*\{[\s\S]*?pointer-events: auto;/);
    assert.doesNotMatch(block, /&__drop-overlay\s*\{[\s\S]*?pointer-events: none;/);
    assert.match(block, /&__drop-close\s*\{[\s\S]*?min-width: 44px;[\s\S]*?min-height: 44px;/);
    assert.match(block, /font-size: 13px;/, "正文 13px >=12px");
    assert.match(scss.slice(scss.indexOf("&__drop-actions {")), /\.lvct-people__drop-dismiss\s*\{[\s\S]*?min-height: 44px;/);
    assert.doesNotMatch(block, /:has\(/, "不得使用 :has(");
    assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b(?!\s*\))/, "不得写死独立颜色值（仅允许 var() 兜底）");
});
