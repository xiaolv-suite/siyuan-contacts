/**
 * T-P0-02c · 业务侧消费生态同步/窗口安全原语
 *
 * 验收：
 * 1. 写前乐观锁：双端并发时，旧内存覆盖被 SyncConflictError 拦截，磁盘保留另一设备数据并触发冲突回调；
 *    热刷新登记新基线后可正常再写；同一设备串行写不误报冲突。
 * 2. sync-end 业务级指纹热刷新：无变化 0 重载 0 回调；有变化只刷新变化键，推进基线后幂等。
 * 3. 业务复制统一委托 safeCopyText（非 HTTPS 降级可用），业务目录无裸 navigator.clipboard.writeText。
 * 4. 业务 Portal 统一经 resolvePortalRoot(ownerDocument) 挂载，副窗文档不落到主窗 document.body。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "siyuan";
import {
    SyncConflictError,
    checkStorageDiskChanged,
    getStorageBaseline,
    loadJsonStrict,
    markStorageBaseline,
    onStorageConflict,
    saveJsonVerified,
} from "../src/data/storage.ts";
import { runSyncHotRefresh } from "../src/services/sync-hot-refresh.ts";
import { SETTINGS_STORAGE_KEY } from "../src/domain/model.ts";
import { VIEW_PREFERENCES_STORAGE_KEY } from "../src/domain/preferences.ts";
import { copyPlainText } from "../src/shared/clipboard.ts";
import { resolvePortalRoot, safeCopyText } from "../src/libs/core/lv-window-bus.ts";
import { attachPopover } from "../src/libs/popover.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

function clone<T>(value: T): T {
    return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

function makeDiskPlugin(disk: Map<string, unknown>) {
    let reads = 0;
    let writes = 0;
    const plugin: any = {
        data: {},
        loadData: async (key: string) => {
            reads += 1;
            const value = disk.get(key);
            return value === undefined ? null : clone(value);
        },
        saveData: async (key: string, value: unknown) => {
            writes += 1;
            disk.set(key, clone(value));
            plugin.data[key] = clone(value);
        },
    };
    return {
        plugin: plugin as unknown as Plugin,
        stats: () => ({ reads, writes }),
    };
}

test("T-P0-02c 写前乐观锁：双端并发时拦截旧内存覆盖，保留另一设备写入，基线热更新后可继续写", async () => {
    const key = "follow-ups.json";
    const disk = new Map<string, unknown>([[key, { items: [{ id: "a", title: "旧值" }] }]]);
    const deviceA = makeDiskPlugin(disk);
    const deviceB = makeDiskPlugin(disk);

    // 双端各自读到同一基线
    assert.deepEqual(await loadJsonStrict(deviceA.plugin, key), { items: [{ id: "a", title: "旧值" }] });
    assert.equal(getStorageBaseline(deviceA.plugin, key).known, true);
    const bInitial = await loadJsonStrict(deviceB.plugin, key);
    assert.deepEqual(bInitial, { items: [{ id: "a", title: "旧值" }] });

    // 设备 B 经同步/写入落盘新数据
    const remoteValue = { items: [{ id: "a", title: "设备 B 新值" }] };
    await saveJsonVerified(deviceB.plugin, key, remoteValue);
    assert.equal(deviceA.stats().writes, 0);

    const conflicts: Array<{ key: string; diskValue: unknown; expectedHash: string | null; diskHash: string | null }> = [];
    const unsubscribe = onStorageConflict(deviceA.plugin, (info) => conflicts.push(info));

    // 设备 A 仍持有旧内存：写前磁盘指纹比对失败，阻止覆盖
    await assert.rejects(
        saveJsonVerified(deviceA.plugin, key, { items: [{ id: "a", title: "设备 A 旧覆盖" }] }),
        (error: unknown) => {
            assert.ok(error instanceof SyncConflictError, "应抛出 SyncConflictError");
            assert.equal(error.name, "SyncConflictError");
            assert.equal(error.code, "SYNC_CONFLICT");
            assert.equal(error.key, key);
            assert.equal(error.info.key, key);
            assert.match(error.message, /已被其他设备更新，已阻止旧内存覆盖写入/);
            assert.match(error.message, new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
            return true;
        },
    );
    assert.equal(deviceA.stats().writes, 0, "冲突时不得调用 saveData");
    assert.deepEqual(disk.get(key), remoteValue, "磁盘必须保留设备 B 的较新数据");
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].key, key);
    assert.deepEqual(conflicts[0].diskValue, remoteValue);
    assert.notEqual(conflicts[0].expectedHash, conflicts[0].diskHash);
    unsubscribe();

    // 业务级热刷新可识别该键变化，并推进基线
    const changed = await checkStorageDiskChanged(deviceA.plugin, [key]);
    assert.equal(changed.length, 1);
    assert.equal(changed[0].key, key);
    assert.deepEqual(changed[0].diskValue, remoteValue);

    // 热刷新后登记新基线：旧内存已合并刷新，写入恢复
    markStorageBaseline(deviceA.plugin, key, disk.get(key));
    assert.equal((await checkStorageDiskChanged(deviceA.plugin, [key])).length, 0);
    const merged = { items: [{ id: "a", title: "设备 A 合并后值" }] };
    await saveJsonVerified(deviceA.plugin, key, merged);
    assert.deepEqual(disk.get(key), merged);
    assert.equal(deviceA.stats().writes, 1);
});

test("T-P0-02c 写前乐观锁：同端连续写入按序通过不误报；缺失基线键被另一设备创建时也拦截", async () => {
    const key = "exchange-records.json";
    const disk = new Map<string, unknown>();
    const deviceA = makeDiskPlugin(disk);
    const deviceB = makeDiskPlugin(disk);

    // 基线为「键不存在」：另一设备先创建，则旧端保存必须冲突
    assert.equal(await loadJsonStrict(deviceA.plugin, key), null);
    assert.deepEqual(getStorageBaseline(deviceA.plugin, key), { known: true, hash: null });
    await loadJsonStrict(deviceB.plugin, key);
    await saveJsonVerified(deviceB.plugin, key, { records: [{ id: "remote" }] });
    await assert.rejects(
        saveJsonVerified(deviceA.plugin, key, { records: [{ id: "local-stale" }] }),
        (error: unknown) => error instanceof SyncConflictError && error.expectedHash === null && error.diskHash !== null,
    );
    assert.deepEqual(disk.get(key), { records: [{ id: "remote" }] });

    // 推进基线后，同端两次并发保存由写队列串行化，各自通过写前比对，不误报冲突
    markStorageBaseline(deviceA.plugin, key, disk.get(key));
    await Promise.all([
        saveJsonVerified(deviceA.plugin, key, { records: [{ id: "local-1" }] }),
        saveJsonVerified(deviceA.plugin, key, { records: [{ id: "local-2" }] }),
    ]);
    assert.deepEqual(disk.get(key), { records: [{ id: "local-2" }] });
    assert.equal(deviceA.stats().writes, 2);
    assert.equal((await checkStorageDiskChanged(deviceA.plugin, [key])).length, 0);
});

test("T-P0-02c sync-end 指纹热刷新：无变化 0 重载 0 广播，有变化只刷新变化键且重复调用幂等", async () => {
    const watched = [SETTINGS_STORAGE_KEY, VIEW_PREFERENCES_STORAGE_KEY, "follow-ups.json", "person-anniversaries.json"];
    const disk = new Map<string, unknown>([
        [SETTINGS_STORAGE_KEY, { schemaVersion: 1, anchorDocId: "anchor-a" }],
        [VIEW_PREFERENCES_STORAGE_KEY, { revision: 1 }],
        ["follow-ups.json", { items: [] }],
        ["person-anniversaries.json", { items: [] }],
    ]);
    const { plugin } = makeDiskPlugin(disk);
    for (const key of watched) await loadJsonStrict(plugin, key);

    let refreshCalls = 0;
    const noChange = await runSyncHotRefresh(plugin, {
        watchedKeys: watched,
        onRefresh: () => { refreshCalls += 1; },
    });
    assert.deepEqual(noChange.refreshedKeys, [], "磁盘指纹未变化不得触发判定刷新");
    assert.deepEqual(noChange.unchangedKeys, watched);
    assert.equal(refreshCalls, 0, "无变化时业务 onRefresh 不得被调用");

    // 模拟另一设备经同步改写 follow-ups.json
    const remote = { items: [{ id: "remote-1" }] };
    disk.set("follow-ups.json", remote);
    const seenChanges: Array<{ key: string; diskValue: unknown }> = [];
    const seenKeys: string[][] = [];
    const refreshed = await runSyncHotRefresh(plugin, {
        watchedKeys: watched,
        onRefresh: (changes, changedKeys) => {
            refreshCalls += 1;
            seenChanges.push(...changes.map((change) => ({ key: change.key, diskValue: change.diskValue })));
            seenKeys.push([...changedKeys]);
        },
    });
    assert.deepEqual(refreshed.refreshedKeys, ["follow-ups.json"]);
    assert.deepEqual(refreshed.unchangedKeys, [SETTINGS_STORAGE_KEY, VIEW_PREFERENCES_STORAGE_KEY, "person-anniversaries.json"]);
    assert.equal(refreshCalls, 1);
    assert.deepEqual(seenKeys, [["follow-ups.json"]]);
    assert.deepEqual(seenChanges, [{ key: "follow-ups.json", diskValue: remote }]);
    assert.equal((await checkStorageDiskChanged(plugin, watched)).length, 0, "热刷新成功后基线必须推进");

    // 重复 sync-end：幂等，不再刷新/回调
    const repeated = await runSyncHotRefresh(plugin, {
        watchedKeys: watched,
        onRefresh: () => { refreshCalls += 1; },
    });
    assert.deepEqual(repeated.refreshedKeys, []);
    assert.equal(refreshCalls, 1);

    // 设置与偏好键变化同样可被识别
    disk.set(SETTINGS_STORAGE_KEY, { schemaVersion: 1, anchorDocId: "anchor-b" });
    disk.set(VIEW_PREFERENCES_STORAGE_KEY, { revision: 2 });
    const both = await runSyncHotRefresh(plugin, {
        watchedKeys: watched,
        onRefresh: () => { refreshCalls += 1; },
    });
    assert.deepEqual(both.refreshedKeys, [SETTINGS_STORAGE_KEY, VIEW_PREFERENCES_STORAGE_KEY]);
    assert.equal(refreshCalls, 2);

    // 非活跃生命周期跳过巡检
    const inactive = await runSyncHotRefresh(plugin, {
        watchedKeys: watched,
        isActive: () => false,
        onRefresh: () => { refreshCalls += 1; },
    });
    assert.deepEqual(inactive.refreshedKeys, []);
    assert.equal(refreshCalls, 2);
});

test("T-P0-02c 业务剪贴板统一委托 safeCopyText，并保留非 HTTPS 降级与业务复制契约", async () => {
    const calls: string[] = [];
    let removed = false;
    const area: any = {
        value: "",
        parentNode: null as any,
        style: { cssText: "" },
        setAttribute: (name: string, value: string) => calls.push(`attr:${name}=${value}`),
        focus: () => calls.push("focus"),
        select: () => calls.push("select"),
        setSelectionRange: (start: number, end: number) => calls.push(`range:${start}-${end}`),
        remove() { removed = true; },
    };
    const fakeDoc: any = {
        defaultView: { navigator: {} },
        body: {
            appendChild(node: any) {
                calls.push("append");
                node.parentNode = { removeChild(child: any) { child.remove(); } };
                return node;
            },
        },
        createElement: (tag: string) => { calls.push(`create:${tag}`); return area; },
        execCommand: (command: string) => { calls.push(`exec:${command}`); return true; },
    };
    const ok = await safeCopyText(" 多行\n文本 ", fakeDoc);
    assert.equal(ok, true);
    assert.equal(area.value, " 多行\n文本 ");
    assert.deepEqual(calls, ["create:textarea", "attr:readonly=", "append", "focus", "select", "range:0-7", "exec:copy"]);
    assert.equal(removed, true, "降级复制完成后必须清理临时 textarea");

    // 业务包装层保留既有契约（非法输入、非文本、空环境拒绝）
    await assert.rejects(copyPlainText(null as unknown as string), /必须是文本/);
    await assert.rejects(copyPlainText("内容", { body: null, execCommand: undefined } as any), /手动选择内容复制/);

    const quickFill = read("src/components/people/QuickFillDialog.svelte");
    assert.match(quickFill, /import \{ copyPlainText \} from "\.\.\/\.\.\/shared\/clipboard"/);
    assert.match(quickFill, /await copyPlainText\(CONTACT_TEMPLATE\)/);
    assert.doesNotMatch(quickFill, /navigator\.clipboard/);
    const clipboard = read("src/shared/clipboard.ts");
    assert.match(clipboard, /import \{ safeCopyText \} from "\.\.\/libs\/core\/lv-window-bus"/);
    assert.equal((clipboard.match(/safeCopyText\(/g) ?? []).length, 2, "标准 API 与降级路径均应委托 safeCopyText");
});

test("T-P0-02c Portal 根随 ownerDocument：浮层挂到副窗 body 而非主窗 document.body", () => {
    class FakeNode {
        parentNode: FakeNode | null = null;
        children: FakeNode[] = [];
        style: Record<string, string> = {};
        classList = { contains: () => false, add() {}, remove() {} };
        name: string;
        ownerDocument: any;
        constructor(name = "node", ownerDocument?: any) {
            this.name = name;
            this.ownerDocument = ownerDocument;
        }
        appendChild(node: FakeNode) {
            if (node.parentNode) node.parentNode.children = node.parentNode.children.filter((child) => child !== node);
            this.children.push(node);
            node.parentNode = this;
            return node;
        }
        insertBefore(node: FakeNode, ref: FakeNode) {
            if (node.parentNode) node.parentNode.children = node.parentNode.children.filter((child) => child !== node);
            const index = this.children.indexOf(ref);
            if (index >= 0) this.children.splice(index, 0, node);
            else this.children.push(node);
            node.parentNode = this;
            return node;
        }
        replaceChild(node: FakeNode, old: FakeNode) {
            const index = this.children.indexOf(old);
            if (node.parentNode) node.parentNode.children = node.parentNode.children.filter((child) => child !== node);
            if (index >= 0) this.children[index] = node;
            else this.children.push(node);
            node.parentNode = this;
            old.parentNode = null;
            return old;
        }
        remove() {
            if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
            this.parentNode = null;
        }
        contains(target: unknown): boolean {
            return target === this || this.children.some((child) => child.contains(target));
        }
        closest() { return null; }
        getAttribute() { return null; }
        setAttribute() {}
        removeAttribute() {}
        getBoundingClientRect() { return { left: 10, right: 210, top: 10, bottom: 210, width: 200, height: 200 }; }
    }

    const mainBody = new FakeNode("main-body");
    const secondaryBody = new FakeNode("secondary-body");
    const secondaryDoc = {
        body: secondaryBody,
        createComment: (text: string) => new FakeNode(`comment:${text}`),
    };
    const wrap = new FakeNode("wrap", secondaryDoc);
    secondaryBody.appendChild(wrap);
    const panel = new FakeNode("panel", secondaryDoc);
    wrap.appendChild(panel);

    const fakeWindow: any = {
        innerWidth: 1280,
        innerHeight: 800,
        addEventListener() {},
        removeEventListener() {},
    };
    const previous = {
        window: (globalThis as any).window,
        document: (globalThis as any).document,
        Node: (globalThis as any).Node,
        ResizeObserver: (globalThis as any).ResizeObserver,
    };
    (globalThis as any).window = fakeWindow;
    (globalThis as any).document = { body: mainBody, documentElement: new FakeNode("html") };
    (globalThis as any).Node = FakeNode;
    (globalThis as any).ResizeObserver = undefined;
    try {
        assert.equal(resolvePortalRoot(wrap as any), secondaryBody, "resolvePortalRoot 必须取 anchor.ownerDocument.body");
        const cleanup = attachPopover(panel as any, wrap as any, () => {}, {
            portalToBody: true,
            disableOutsideClick: true,
        });
        assert.equal(panel.parentNode, secondaryBody, "浮层应挂到归属副窗的 body");
        assert.equal(mainBody.children.includes(panel), false, "不得落到主窗 document.body");
        cleanup();
        assert.equal(panel.parentNode, wrap, "清理后应归还原容器");
    } finally {
        (globalThis as any).window = previous.window;
        (globalThis as any).document = previous.document;
        (globalThis as any).Node = previous.Node;
        (globalThis as any).ResizeObserver = previous.ResizeObserver;
    }
});

test("T-P0-02c 静态门禁：业务目录无裸剪贴板调用、无 document.body.appendChild，核心入口已接线", () => {
    const srcRoot = path.join(ROOT, "src");
    const files: string[] = [];
    const walk = (dir: string) => {
        for (const entry of readdirSync(dir)) {
            const full = path.join(dir, entry);
            if (statSync(full).isDirectory()) walk(full);
            else if (/\.(ts|svelte)$/.test(entry)) files.push(full);
        }
    };
    walk(srcRoot);

    const bareClipboard: string[] = [];
    const barePortal: string[] = [];
    const migrated = [
        "src/components/people/QuickFillDialog.svelte",
        "src/components/dashboard/ActivityHeatmap.svelte",
        "src/components/close-guard.ts",
        "src/components/SyncRemindersCard.svelte",
        "src/libs/popover.ts",
        "src/panels/ui-coordinator.ts",
    ];
    for (const file of files) {
        const rel = path.relative(ROOT, file).replace(/\\/g, "/");
        const text = readFileSync(file, "utf8");
        if (!rel.startsWith("src/libs/")) {
            if (/navigator\s*\.\s*clipboard\s*\.\s*writeText\s*\(/.test(text)) bareClipboard.push(rel);
            if (/document\s*\.\s*body\s*\.\s*appendChild\s*\(/.test(text)) barePortal.push(rel);
        }
    }
    assert.deepEqual(bareClipboard, [], `业务代码不得再裸调 navigator.clipboard.writeText：${bareClipboard.join(", ")}`);
    assert.deepEqual(barePortal, [], `业务代码不得再直接 document.body.appendChild：${barePortal.join(", ")}`);
    for (const rel of migrated) {
        assert.match(read(rel), /resolvePortalRoot|copyPlainText|safeCopyText/, `${rel} 应已迁移到生态原语`);
    }
    assert.match(read("src/libs/popover.ts"), /resolvePortalRoot\(wrap\)\.appendChild\(panel\)|portalRoot\.appendChild\(panel\)/);
    assert.match(read("src/shared/clipboard.ts"), /safeCopyText\(/);

    const index = read("src/index.ts");
    assert.match(index, /import \{ runSyncHotRefresh/);
    assert.match(index, /handleSyncEnd\(\): Promise<SyncHotRefreshResult>/);
    assert.match(index, /runSyncHotRefresh\(this,/);
    assert.match(index, /subscribeStorageConflict\(this, this\.onStorageConflict\)/);
    assert.match(index, /for \(const eventName of \["sync-end", "sync-fail"\] as const\)/);
    assert.match(index, /this\.eventBus\.on\(eventName, onSyncSettled\)/);
    assert.match(index, /window\.addEventListener\(eventName, onSyncSettled\)/);
    assert.match(index, /now - this\.lastStorageConflictToastAt > 5000/);
    assert.match(index, /this\.emitDataChanged\(\{ topics: \["all"\], preferencesRevision: this\.viewPreferences\.revision \}\)/);
});
