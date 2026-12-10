/**
 * topic#47 小驴人脉：PersonDetail 常住地/籍贯地区选择器「省/市/县无法收回、多个下拉同时展开」回归
 *
 * 根因：RegionPicker 的浮层放在 {#if activeMenu} 条件块里并 portalToBody。
 * 关闭/切换层级时 Svelte 先移除面板节点，再执行 attachPopover 的 effect teardown；
 * 旧清理逻辑无条件把面板 replaceChild 回占位符，等于把已卸载的节点重新塞回 DOM，
 * 形成 Svelte 不再管理的「幽灵浮层」——点外部、Esc、`lvct:dismiss-popovers` 都清不掉，
 * 每切一次省/市/县就多叠一层。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { attachPopover } from "../src/libs/popover.ts";

const root = resolve(import.meta.dirname, "..");
const readSrc = (rel: string) => readFileSync(resolve(root, "src", rel), "utf8");

const winListeners = new Map<string, Set<(e: any) => void>>();
const fakeWindow: any = {
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener(type: string, fn: (e: any) => void) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (e: any) => void) {
        winListeners.get(type)?.delete(fn);
    },
};

class FakeNode {
    parentNode: FakeNode | null = null;
    children: FakeNode[] = [];
    style: Record<string, string> = {};
    attrs: Record<string, string> = {};
    classList = {
        _set: new Set<string>(),
        contains(c: string) { return this._set.has(c); },
        add(c: string) { this._set.add(c); },
        remove(c: string) { this._set.delete(c); },
        toggle(c: string, force?: boolean) {
            const on = force === undefined ? !this._set.has(c) : force;
            if (on) this._set.add(c); else this._set.delete(c);
            return on;
        },
    };
    rect = { left: 0, right: 0, top: 0, bottom: 200, width: 200, height: 200 };
    name: string;
    constructor(name = "node") {
        this.name = name;
    }
    private detach() {
        if (this.parentNode) {
            this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
        }
    }
    appendChild(node: FakeNode) {
        node.detach();
        this.children.push(node);
        node.parentNode = this;
        return node;
    }
    insertBefore(node: FakeNode, ref: FakeNode) {
        node.detach();
        const idx = this.children.indexOf(ref);
        if (idx >= 0) this.children.splice(idx, 0, node);
        else this.children.push(node);
        node.parentNode = this;
        return node;
    }
    replaceChild(node: FakeNode, old: FakeNode) {
        const idx = this.children.indexOf(old);
        node.detach();
        if (idx >= 0) this.children[idx] = node;
        else this.children.push(node);
        node.parentNode = this;
        old.parentNode = null;
        return old;
    }
    remove() {
        this.detach();
        this.parentNode = null;
    }
    contains(target: unknown): boolean {
        if (target === this) return true;
        return this.children.some((c) => c.contains(target));
    }
    getBoundingClientRect() {
        return this.rect as DOMRect;
    }
    getAttribute(k: string) {
        return this.attrs[k] ?? null;
    }
    setAttribute(k: string, v: string) {
        this.attrs[k] = v;
    }
    removeAttribute(k: string) {
        delete this.attrs[k];
    }
    closest(sel: string) {
        return sel === "[data-lvct-theme]" ? { getAttribute: () => "ocean" } : null;
    }
}

function withFakeDom(run: (ctx: { body: FakeNode; makeStage: () => { wrap: FakeNode; panel: FakeNode } }) => void) {
    const prev = { window: globalThis.window, document: globalThis.document, Node: globalThis.Node, ResizeObserver: globalThis.ResizeObserver };
    const body = new FakeNode("body");
    Object.assign(globalThis, {
        window: fakeWindow,
        document: { body, documentElement: new FakeNode("html"), createComment: () => new FakeNode("comment") },
        Node: FakeNode,
        ResizeObserver: undefined,
    });
    const makeStage = () => {
        const wrap = new FakeNode("wrap");
        const panel = new FakeNode("panel");
        wrap.appendChild(panel);
        body.appendChild(wrap);
        return { wrap, panel };
    };
    try {
        run({ body, makeStage });
    } finally {
        Object.assign(globalThis, prev);
    }
}

test("1. 条件块先卸载面板再跑 teardown 时：不得把已卸载面板塞回原位（幽灵浮层根因）", () => {
    withFakeDom(({ makeStage }) => {
        const { wrap, panel } = makeStage();
        const cleanup = attachPopover(panel as unknown as HTMLElement, wrap as unknown as HTMLElement, () => {}, {
            portalToBody: true,
            disableOutsideClick: true,
        });
        assert.equal(panel.parentNode?.name, "body", "开启 portalToBody 时应挂到 body");

        // Svelte 卸载 {#if} 分支：先移除面板节点，随后 effect teardown 才执行
        panel.remove();
        cleanup();

        assert.equal(panel.parentNode, null, "已卸载的面板不得被重新插入文档");
        assert.deepEqual(wrap.children, [], "占位注释必须一并移除，不能在原容器里留垃圾节点");
    });
});

test("2. 关闭时面板仍在 body：占位符归位，浮层正常回到原容器且不留占位注释", () => {
    withFakeDom(({ makeStage }) => {
        const { wrap, panel } = makeStage();
        const cleanup = attachPopover(panel as unknown as HTMLElement, wrap as unknown as HTMLElement, () => {}, {
            portalToBody: true,
            disableOutsideClick: true,
        });
        cleanup();
        assert.equal(panel.parentNode, wrap, "面板仍在 body 时应归位到原容器");
        assert.deepEqual(wrap.children, [panel], "不得残留占位注释");
        assert.equal(panel.getAttribute("data-lvct-theme"), null, "主题属性应还原");
    });
});

test("3. 反复省→市→县切换并逐层关闭后，页面不得累积任何孤儿浮层节点", () => {
    withFakeDom(({ body, makeStage }) => {
        const { wrap, panel: initial } = makeStage();
        initial.remove();
        const seen = new Set<FakeNode>();
        for (let level = 0; level < 3; level += 1) {
            const panel = new FakeNode(`panel-${level}`);
            panel.rect = { ...panel.rect, top: level * 40, bottom: level * 40 + 200 };
            wrap.appendChild(panel);
            seen.add(panel);
            const cleanup = attachPopover(panel as unknown as HTMLElement, wrap as unknown as HTMLElement, () => {}, {
                portalToBody: true,
                disableOutsideClick: true,
            });
            // 切到下一级：条件块销毁旧面板 → teardown
            panel.remove();
            cleanup();
        }
        assert.deepEqual(wrap.children, [], "三级切换后原容器不应残留面板或占位注释");
        const danglingInBody = body.children.flatMap(function walk(node: FakeNode): FakeNode[] {
            return [node, ...node.children.flatMap(walk)];
        }).filter((node) => node.name.startsWith("panel-"));
        assert.deepEqual(danglingInBody, [], "body 下不得残留任何已卸载的面板");
        assert.equal(seen.size, 3);
    });
});

test("4. RegionPicker 单层展开状态：同层级点击收回、Esc/选毕/点外部关闭，且仅渲染一个浮层", () => {
    const src = readSrc("components/people/RegionPicker.svelte");
    assert.match(src, /let openLevel = \$state<RegionLevel \| null>\(null\)/, "必须只有单一 openLevel 状态，杜绝多级同时展开");
    assert.match(src, /if \(openLevel === level\) \{\s*\n\s*openLevel = null;\s*\n\s*return;/, "点击已展开的层级必须收回（toggle）");
    assert.match(src, /if \(event\.key === "Escape"\)[\s\S]*closeMenu\(true\)/, "Esc 必须关闭并归还焦点");
    assert.match(src, /function pickOption[\s\S]*openLevel = null;/, "选择任一项后必须关闭浮层");
    assert.match(src, /attachPopover\(panelEl, wrapEl, \(\) => closeMenu\(false\)/, "点击外部必须关闭浮层");
    assert.match(src, /portalToBody:\s*true/, "保留 portalToBody 以脱离 Workbench transform 包含块");
    assert.equal((src.match(/class="lvct-region-picker__panel"/g) ?? []).length, 1, "同一时刻只允许一个下拉浮层面板");
    assert.doesNotMatch(src, /<select\b/, "不得回退到原生 select");
});
