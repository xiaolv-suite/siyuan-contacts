/**
 * topic#44 小驴人脉 5 项实机真 Bug 与高优体验重构回归测试
 */
import { readStyleSources } from "./style-sources.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attachPopover } from "../src/libs/popover.ts";

const root = resolve(import.meta.dirname, "..");
const readSrc = (rel: string) => readFileSync(resolve(root, "src", rel), "utf8");

function makeNodeHarness(innerWidth = 1200, innerHeight = 800) {
    const winListeners = new Map<string, Set<(e: any) => void>>();
    class FakeNode {
        parent: FakeNode | null = null;
        children: FakeNode[] = [];
        style: Record<string, string> = {};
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
        rect = { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
        append(...nodes: FakeNode[]) {
            for (const n of nodes) {
                n.parent = this;
                this.children.push(n);
            }
        }
        remove() {
            if (!this.parent) return;
            this.parent.children = this.parent.children.filter((c) => c !== this);
            this.parent = null;
        }
        contains(target: unknown): boolean {
            if (target === this) return true;
            return this.children.some((c) => c.contains(target));
        }
        getBoundingClientRect() {
            return this.rect as DOMRect;
        }
    }
    const fakeWindow: any = {
        innerWidth,
        innerHeight,
        addEventListener(type: string, fn: (e: any) => void) {
            if (!winListeners.has(type)) winListeners.set(type, new Set());
            winListeners.get(type)!.add(fn);
        },
        removeEventListener(type: string, fn: (e: any) => void) {
            winListeners.get(type)?.delete(fn);
        },
        dispatch(type: string, event: any) {
            for (const fn of [...(winListeners.get(type) ?? [])]) fn(event);
        },
    };
    return { FakeNode, fakeWindow };
}

test("1. 卡片容器悬停不设 transform，防止创建 fixed containing block 甩飞 PersonPicker 浮层", () => {
    const scss = readStyleSources();
    const homeHoverBlock = scss.match(/\.lvct-home__card:hover\s*\{[^}]*\}/);
    const orgsHoverBlock = scss.match(/\.lvct-orgs-view__card:hover\s*\{[^}]*\}/);
    assert.ok(homeHoverBlock, "必须存在 .lvct-home__card:hover 样式块");
    assert.ok(orgsHoverBlock, "必须存在 .lvct-orgs-view__card:hover 样式块（原混合选择器按分包拆分）");
    assert.doesNotMatch(homeHoverBlock[0], /\btransform\s*:/, ".lvct-home__card:hover 禁止使用 transform");
    assert.doesNotMatch(orgsHoverBlock[0], /\btransform\s*:/, ".lvct-orgs-view__card:hover 禁止使用 transform");

    const pickerSrc = readSrc("components/people/PersonPicker.svelte");
    assert.match(pickerSrc, /attachPopover\([\s\S]*anchor:\s*triggerEl[\s\S]*align:\s*"start"[\s\S]*matchAnchorWidth:\s*true[\s\S]*preferBelow:\s*true/);
});

test("2. attachPopover 支持左对齐、匹配锚点宽度、preferBelow 优先向下展开及内部节点移除防误关", async () => {
    const { FakeNode, fakeWindow } = makeNodeHarness(1200, 800);
    const prev = {
        window: globalThis.window,
        Node: globalThis.Node,
        ResizeObserver: globalThis.ResizeObserver,
    };
    Object.assign(globalThis, {
        window: fakeWindow,
        Node: FakeNode,
        ResizeObserver: undefined,
    });

    try {
        const body = new FakeNode();
        const wrap = new FakeNode();
        const anchor = new FakeNode();
        const panel = new FakeNode();
        const innerBtn = new FakeNode();
        panel.append(innerBtn);
        wrap.append(anchor, panel);
        body.append(wrap);

        // 场景 A：屏幕中部（下方有 400px 空间），preferBelow=true 强制向下展开并左对齐、等宽
        anchor.rect = { left: 820, right: 1020, top: 360, bottom: 396, width: 200, height: 36 };
        panel.rect = { left: 0, right: 200, top: 0, bottom: 260, width: 200, height: 260 };

        let closed = 0;
        let cleanup = attachPopover(panel as unknown as HTMLElement, wrap as unknown as HTMLElement, () => { closed += 1; }, {
            anchor: anchor as unknown as HTMLElement,
            align: "start",
            matchAnchorWidth: true,
            preferBelow: true,
        });

        assert.equal(panel.style.left, "820px");
        assert.equal(panel.style.top, "400px");
        assert.equal(panel.style.minWidth, "200px");

        // 内部按钮在 pointerdown 后被卸载，随后的 click 不得误关浮层
        await new Promise((r) => setTimeout(r, 20));
        fakeWindow.dispatch("pointerdown", { target: innerBtn });
        innerBtn.remove();
        fakeWindow.dispatch("click", { target: innerBtn });
        assert.equal(closed, 0, "内部按钮自移除后不得误判为外部点击关闭");
        cleanup();

        // 场景 B：屏幕极底部（下方仅 80px），才向上翻转并钳制 maxHeight
        anchor.rect = { left: 100, right: 300, top: 680, bottom: 712, width: 200, height: 32 };
        panel.rect = { left: 0, right: 200, top: 0, bottom: 260, width: 200, height: 260 };
        cleanup = attachPopover(panel as unknown as HTMLElement, wrap as unknown as HTMLElement, () => {}, {
            anchor: anchor as unknown as HTMLElement,
            align: "start",
            matchAnchorWidth: true,
            preferBelow: true,
        });
        assert.equal(panel.style.top, "416px");
        cleanup();
    } finally {
        Object.assign(globalThis, prev);
    }
});

test("3. RegionPicker 改为定高自绘下拉浮层优先向下展开，常用地区置顶", () => {
    const src = readSrc("components/people/RegionPicker.svelte");
    assert.doesNotMatch(src, /<select\b/, "RegionPicker 不应再使用会被系统强行上翻的原生 <select>");
    assert.match(src, /lvct-region-picker__panel/);
    assert.match(src, /max-height:\s*260px;\s*\n\s*max-width:/);
    assert.match(src, /preferBelow:\s*true/);
    assert.match(src, /常用地区[\s\S]*全部地区/);
});

test("4. PersonDetail 顶部直出联系人标签胶囊、× 移除与 + 标签快捷增删", () => {
    const src = readSrc("components/people/PersonDetail.svelte");
    assert.match(src, /lvct-detail__hero-tags/);
    assert.match(src, /lvct-detail__tag-remove/);
    assert.match(src, /lvct-detail__tag-add-btn/);
    assert.match(src, />\{text\("c3_personDetailTag", "\+ 标签"\)\}<\/button>/);
    assert.match(src, /handleRemoveTag/);
    assert.match(src, /handleAddCustomTag/);
    assert.match(src, /frequentHistoryTags/);
    assert.match(src, /onlyFields:\s*\["tags"\]/);
});

test("5. PeopleView 更多筛选打通标签胶囊联动（>=2 个才出全部/任一）并去黑话简化为 3 项+折叠精确条件", () => {
    const src = readSrc("components/people/PeopleView.svelte");
    const panelStart = src.indexOf('id="lvct-people-moremenu-panel"');
    const panelEnd = src.indexOf("{#snippet actionControls()}", panelStart);
    const panel = src.slice(panelStart, panelEnd);

    assert.doesNotMatch(panel, /高级筛选/);
    assert.doesNotMatch(panel, /只显示已核实资料/);
    assert.doesNotMatch(panel, /仅匹配已核实的当前分类与当前本人称谓/);
    assert.match(panel, /按标签筛选/);
    assert.match(panel, /tagFilter\.length >= 2/);
    assert.match(panel, /同时满足全部/);
    assert.match(panel, /满足任一/);
    assert.match(panel, /还没有给联系人打标签，可在人物详情页随时添加/);
    assert.match(panel, /text\("peopleFilterRelationStatusLabel"/);
    assert.match(panel, /text\("peopleFilterRegionLabel"/);
    assert.match(panel, /<details class="lvct-people__moremenu-fold"/);
    assert.match(panel, /更多精确条件/);
    assert.match(panel, /重置筛选/);
});

test("6. findPersonBacklinks 汇总双链 + 主名 + 文档 alias + 人脉别名提及，过滤 <2 字短词并按块 ID 去重", async () => {
    const executedSql: string[] = [];
    const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === "siyuan") {
                return {
                    shortCircuit: true,
                    url: "data:text/javascript," + encodeURIComponent(
                        `export function fetchPost(route, body, callback) { globalThis.__topic44FetchPost(route, body).then(callback); }`
                        + `\nexport function fetchSyncPost() { return { code: 0, data: null }; }`,
                    ),
                };
            }
            if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
                const candidate = new URL(specifier + ".ts", context.parentURL);
                if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
            }
            return nextResolve(specifier, context);
        },
    });

    (globalThis as any).__topic44FetchPost = async (route: string, body: { stmt?: string }) => {
        if (route !== "/api/query/sql") return { code: 0, msg: "", data: [] };
        const stmt = String(body?.stmt ?? "");
        executedSql.push(stmt);
        if (stmt.includes("FROM refs r")) {
            return {
                code: 0,
                msg: "",
                data: [
                    {
                        blockId: "20261203120001-link001",
                        rootId: "20261203120000-note001",
                        content: "会议纪要提到 ((20261203110000-person1 '张三'))",
                        hpath: "/项目/会议纪要",
                        created: "20261203120001",
                        updated: "20261203120001",
                    },
                ],
            };
        }
        if (stmt.includes("SELECT alias FROM blocks")) {
            return { code: 0, msg: "", data: [{ alias: "老张, 张总; X" }] };
        }
        if (stmt.includes("WHERE type IN ('p', 'h')")) {
            return {
                code: 0,
                msg: "",
                data: [
                    {
                        blockId: "20261203120001-link001", // 与双链重复，必须去重
                        rootId: "20261203120000-note001",
                        content: "会议纪要提到 ((20261203110000-person1 '张三'))",
                        hpath: "/项目/会议纪要",
                        created: "20261203120001",
                        updated: "20261203120001",
                    },
                    {
                        blockId: "20261203120002-ment001",
                        rootId: "20261203120000-note002",
                        content: "张三今天发来最新报价",
                        hpath: "/商务/报价",
                        created: "20261203120002",
                        updated: "20261203120002",
                    },
                    {
                        blockId: "20261203120003-ment002",
                        rootId: "20261203120000-note003",
                        content: "和老张以及张总确认了交付节奏",
                        hpath: "/商务/周报",
                        created: "20261203120003",
                        updated: "20261203120003",
                    },
                    {
                        blockId: "20261203120004-ment003",
                        rootId: "20261203120000-note004",
                        content: "张工补充了接口细节",
                        hpath: "/研发/评审",
                        created: "20261203120004",
                        updated: "20261203120004",
                    },
                ],
            };
        }
        return { code: 0, msg: "", data: [] };
    };

    try {
        const { findPersonBacklinks } = await import(`../src/api/blocks.ts?topic44=${Date.now()}`);
        const items = await findPersonBacklinks("20261203110000-person1", "张三", 50, ["张工", "老张", "A"]);
        assert.equal(items.length, 4, "应汇总双链 + 主名 + 文档 alias + 插件别名共 4 条且不重复");
        assert.equal(items.filter((i: any) => i.kind === "link").length, 1);
        assert.equal(items.filter((i: any) => i.kind === "mention").length, 3);

        const mentionSql = executedSql.find((s) => s.includes("WHERE type IN ('p', 'h')")) ?? "";
        assert.match(mentionSql, /content LIKE '%张三%'/);
        assert.match(mentionSql, /content LIKE '%老张%'/);
        assert.match(mentionSql, /content LIKE '%张总%'/);
        assert.match(mentionSql, /content LIKE '%张工%'/);
        assert.doesNotMatch(mentionSql, /'%X%'/);
        assert.doesNotMatch(mentionSql, /'%A%'/);

        const insightsSrc = readSrc("services/insights.ts");
        assert.match(insightsSrc, /loadContactAliasIndex/);
        assert.match(insightsSrc, /findPersonBacklinks\(docId,\s*currentName,\s*50,\s*pluginAliases\)/);
    } finally {
        hooks.deregister();
        delete (globalThis as any).__topic44FetchPost;
    }
});

test("7. 名册主搜索默认仅保留直接命中本人（姓名命中排前），关联邻居退入折叠列表", async () => {
    const { matchesContactName, splitContactSearchResults, filterContactSearch } = await import("../src/domain/contact-search.ts");
    const mk = (docId: string, name: string, relatedItemIds: string[] = [], extra: Record<string, any> = {}) => ({
        docId,
        itemId: `item-${docId}`,
        name,
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "",
        isLunar: false,
        group: "",
        tags: [],
        relatedItemIds,
        ...extra,
    });
    const shi = mk("shi", "师忠轩", ["item-sun1"]);
    const sun1 = mk("sun1", "孙吉川", ["item-shi"]);
    const sun2 = mk("sun2", "孙建耀");
    const other = mk("other", "赵四", [], { address: "孙村路88号" });
    const people = [shi, sun1, sun2, other];

    const { direct, relatedOnly } = splitContactSearchResults(people, "孙");
    assert.deepEqual(direct.map((p) => p.name), ["孙吉川", "孙建耀", "赵四"]);
    assert.equal(direct.some((p) => p.name === "师忠轩"), false, "无关关联人师忠轩不得混入主搜索结果");
    assert.equal(relatedOnly.length, 1);
    assert.equal(relatedOnly[0].person.name, "师忠轩");
    assert.deepEqual(relatedOnly[0].viaNames, ["孙吉川"]);
    assert.equal(matchesContactName(sun1, "孙"), true);
    assert.equal(matchesContactName(other, "孙"), false);

    // 原有 filterContactSearch 契约仍保持兼容
    assert.equal(filterContactSearch(people, "孙").some((p) => p.name === "师忠轩"), true);

    const peopleViewSrc = readSrc("components/people/PeopleView.svelte");
    assert.match(peopleViewSrc, /splitContactSearchResults\(people,\s*searchText,\s*groupFilter\)/);
    assert.match(peopleViewSrc, /relatedOnlyNeighbors/);
    assert.match(peopleViewSrc, /matchesContactName\(p,\s*searchText\)/);
});

test("8. RegionPicker 开启 portalToBody 脱离 transformed Workbench 祖先，且下滑拖拽立即关闭浮层", () => {
    const regionSrc = readSrc("components/people/RegionPicker.svelte");
    assert.match(regionSrc, /portalToBody:\s*true/);
    const wbSrc = readSrc("components/Workbench.svelte");
    assert.match(wbSrc, /lvct:dismiss-popovers/);

    const { FakeNode, fakeWindow } = makeNodeHarness(390, 844);
    class PortalNode extends FakeNode {
        parentNode: PortalNode | null = null;
        attrs: Record<string, string> = {};
        append(node: PortalNode) {
            node.parentNode = this;
            node.parent = this;
            this.children.push(node);
        }
        appendChild(node: PortalNode) {
            if (node.parentNode) {
                node.parentNode.children = node.parentNode.children.filter((c) => c !== node);
            }
            node.parentNode = this;
            node.parent = this;
            this.children.push(node);
            return node;
        }
        insertBefore(newNode: PortalNode, refNode: PortalNode) {
            const idx = this.children.indexOf(refNode);
            newNode.parentNode = this;
            newNode.parent = this;
            if (idx >= 0) this.children.splice(idx, 0, newNode);
            else this.children.push(newNode);
            return newNode;
        }
        replaceChild(newNode: PortalNode, oldNode: PortalNode) {
            const idx = this.children.indexOf(oldNode);
            if (newNode.parentNode) {
                newNode.parentNode.children = newNode.parentNode.children.filter((c) => c !== newNode);
            }
            newNode.parentNode = this;
            newNode.parent = this;
            if (idx >= 0) this.children[idx] = newNode;
            else this.children.push(newNode);
            oldNode.parentNode = null;
            oldNode.parent = null;
            return oldNode;
        }
        getAttribute(k: string) { return this.attrs[k] ?? null; }
        setAttribute(k: string, v: string) { this.attrs[k] = v; }
        removeAttribute(k: string) { delete this.attrs[k]; }
        closest(sel: string) {
            return sel === "[data-lvct-theme]" ? { getAttribute: () => "ocean" } : null;
        }
    }
    const body = new PortalNode();
    const wrap = new PortalNode();
    const panel = new PortalNode();
    wrap.appendChild(panel);
    panel.rect = { left: 0, right: 200, top: 0, bottom: 200, width: 200, height: 200 };
    wrap.rect = { left: 16, right: 374, top: 200, bottom: 240, width: 358, height: 40 };

    const prev = { window: globalThis.window, document: globalThis.document, Node: globalThis.Node, ResizeObserver: globalThis.ResizeObserver };
    Object.assign(globalThis, {
        window: fakeWindow,
        Node: PortalNode,
        ResizeObserver: undefined,
        document: { body, documentElement: new PortalNode(), createComment: () => new PortalNode() },
    });
    let closed = 0;
    try {
        const cleanup = attachPopover(panel as any, wrap as any, () => { closed += 1; }, { portalToBody: true, disableOutsideClick: true });
        assert.equal(panel.parentNode, body, "开启 portalToBody 时必须把面板移至 document.body");
        assert.equal(panel.getAttribute("data-lvct-theme"), "ocean");
        const portalZ = Number(panel.style.zIndex);
        assert.ok(portalZ >= 200 && portalZ <= 1349, `portal 浮层动态层级应位于 popover 令牌与确认框 1350 之间，实际 ${portalZ}`);
        fakeWindow.dispatch("lvct:dismiss-popovers", {});
        assert.equal(closed, 1, "收到 lvct:dismiss-popovers 事件应关闭浮层");
        cleanup();
        assert.equal(panel.parentNode, wrap, "清理时应归位到原占位节点");
    } finally {
        Object.assign(globalThis, prev);
    }
});

test("9. 全局搜索 scoreOmniResult 按精确/前缀/包含相关度统一评分，不被类型硬拼接截胡", async () => {
    const { scoreOmniResult } = await import("../src/domain/contact-search.ts");
    const weakPerson = scoreOmniResult("腾讯", "张三", "腾讯合作方", 0);
    const exactOrg = scoreOmniResult("腾讯", "腾讯", "科技公司", 1);
    const prefixEvent = scoreOmniResult("腾讯", "腾讯会议对齐", "产品讨论", 2);
    assert.ok(exactOrg > prefixEvent && prefixEvent > weakPerson, `排序分值应满足 exactOrg(${exactOrg}) > prefixEvent(${prefixEvent}) > weakPerson(${weakPerson})`);

    const uiCoordSrc = readSrc("panels/ui-coordinator.ts");
    assert.match(uiCoordSrc, /scoreOmniResult\(/);
    assert.match(uiCoordSrc, /scored\.sort\(\(a,\s*b\)\s*=>\s*b\.score\s*-\s*a\.score\)/);
    const mobileSearchSrc = readSrc("components/dashboard/MobileGlobalSearchModal.svelte");
    assert.match(mobileSearchSrc, /scoreOmniResult\(/);
});

test("10. 面向用户的文案与 i18n 不再残留「文档投影」工程黑话", () => {
    const zh = readFileSync(resolve(root, "public/i18n/zh-CN.json"), "utf8");
    const en = readFileSync(resolve(root, "public/i18n/en.json"), "utf8");
    assert.doesNotMatch(zh, /文档投影/);
    assert.doesNotMatch(en, /document projections/i);
    assert.match(zh, /部分联系人文档尚未同步确认/);
    for (const rel of [
        "components/people/detail/PersonRelationsTab.svelte",
        "services/relations.ts",
        "services/ai-extract.ts",
    ]) {
        assert.doesNotMatch(readSrc(rel), /文档投影/, `${rel} 不得暴露工程词「文档投影」`);
    }
});
