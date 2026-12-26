import { compileStyleSources, readStyleSources } from "./style-sources.ts";
/**
 * 阶段 1 逐仓 S 级缺陷回归（小驴人脉）：
 * P-01 受控区块聚合提示/批量复核/记账补写/提醒去重；P-02 隐私遮挡交互；
 * P-03 清键规范统一；P-04 地图图层抽屉 Esc/焦点与画布说明；P-11 列表 44px 热区。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { registerHooks } from "node:module";
import ts from "typescript";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

let transport: (route: string, body: Record<string, unknown>) => Promise<{ code: number; msg: string; data: unknown }>
    = async () => ({ code: 0, msg: "", data: null });

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") {
            return {
                shortCircuit: true,
                url: "data:text/javascript," + encodeURIComponent(
                    `export function fetchPost(route,body,cb,timeout,fail){globalThis.__lvctPhase1Transport(route,body).then(cb,error=>{if(typeof fail==="function")fail(error);else cb({code:-1,msg:String(error),data:null});});}` +
                    `\nexport function fetchSyncPost(){return {code:0,data:null};}` +
                    `\nexport function getFrontend(){return "desktop";}` +
                    `\nexport class Plugin{}` +
                    `\nexport class Dialog{constructor(){this.element={};}destroy(){}}` +
                    `\nexport class Menu{addItem(){}open(){}}` +
                    `\nexport function getActiveEditor(){return null;}` +
                    `\nexport function openTab(){}` +
                    `\nexport function openMobileFileById(){}`,
                ),
            };
        }
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            const candidate = new URL(specifier + ".ts", context.parentURL);
            if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

Reflect.set(globalThis, "__lvctPhase1Transport", (route: string, body: Record<string, unknown>) => transport(route, body));
test.after(() => hooks.deregister());

const {
    PRIVACY_SHIELD_REVEAL_SECONDS,
    privacyShieldAfterClick,
    privacyShieldAfterLongPress,
    privacyShieldAfterUndo,
    privacyShieldAfterTick,
} = await import("../src/domain/privacy-mask.ts");
const { CONTACTS_PLUGIN_VERSION } = await import("../src/domain/app-version.ts");
const { channelsSectionMarkdown } = await import("../src/domain/doc-section.ts");
const {
    ManagedSectionUserEditError,
    CHANNELS_SECTION_ATTR,
    syncChannelsDocSection,
    computeManagedSectionHash,
    runManagedSectionBlockedBatch,
} = await import("../src/services/doc-section.ts");
const {
    SECTION_HASHES_STORAGE_KEY,
    loadManagedSectionHashes,
    getManagedSectionHash,
} = await import("../src/data/section-hashes.ts");
const {
    SECTION_REVIEW_STORAGE_KEY,
    loadManagedSectionReviewStore,
    upsertPendingManagedSection,
    claimManagedSectionReminder,
} = await import("../src/data/section-review.ts");
const {
    listPendingManagedSections,
    keepManagedSectionBaseline,
    adoptManagedSectionTemplate,
    resolveManagedSectionReviewItem,
    batchResolveManagedSections,
} = await import("../src/services/managed-section-review.ts");
const { lvNotify } = await import("../src/libs/lv-notice-kit.ts");

const DOC = "20261218000000-doc0001";
const BLK = "20261218000000-blk0001";
const LONG_PRESS = { active: false, revealSeconds: 0, undoVisible: false };
const revealState = { active: true, revealSeconds: 0, undoVisible: false };

function ok(data: unknown = null) {
    return { code: 0, msg: "", data };
}

function memoryPlugin(memory: Map<string, unknown>) {
    return {
        loadData: async (key: string) => (memory.has(key) ? structuredClone(memory.get(key)) : null),
        saveData: async (key: string, value: unknown) => { memory.set(key, structuredClone(value)); },
    } as never;
}

interface MockBlock { id: string; docId: string; attr: string; markdown: string }

function makeKernel() {
    const docs = new Set<string>();
    const blocks: MockBlock[] = [];
    const calls: Array<{ route: string; body: Record<string, unknown> }> = [];
    let seq = 0;
    transport = async (route, body) => {
        calls.push({ route, body });
        if (route === "/api/sqlite/flushTransaction") return ok();
        if (route === "/api/query/sql") {
            const stmt = String(body.stmt ?? "");
            const docMatch = stmt.match(/SELECT id FROM blocks WHERE id = '([^']+)' AND type = 'd'/);
            if (docMatch) return ok(docs.has(docMatch[1]) ? [{ id: docMatch[1] }] : []);
            const marked = stmt.match(/SELECT id, markdown FROM blocks WHERE root_id = '([^']+)' AND ial LIKE '%([^']+)="%'/);
            if (marked) {
                return ok(blocks.filter((b) => b.docId === marked[1] && b.attr === marked[2])
                    .map((b) => ({ id: b.id, markdown: b.markdown })));
            }
            const dup = stmt.match(/SELECT id, ial FROM blocks WHERE root_id = '([^']+)' AND ial LIKE '%custom-lvct-%'/);
            if (dup) {
                return ok(blocks.filter((b) => b.docId === dup[1])
                    .map((b) => ({ id: b.id, ial: `{: ${b.attr}="1"}` })));
            }
            return ok([]);
        }
        if (route === "/api/block/insertBlock" || route === "/api/block/appendBlock") {
            const raw = String(body.data ?? "");
            const attr = raw.match(/\{:[^\n]*\b(custom-[a-z0-9-]+)="1"/)?.[1] ?? "";
            const id = `20261218000000-n${String(++seq).padStart(6, "0")}`;
            const docId = String(body.parentID ?? body.previousID ?? DOC);
            blocks.push({ id, docId, attr, markdown: raw });
            return ok([{ doOperations: [{ id, action: "insert" }] }]);
        }
        if (route === "/api/block/updateBlock") {
            const block = blocks.find((b) => b.id === body.id);
            if (!block) return { code: -1, msg: "区块不存在", data: null };
            block.markdown = String(body.data ?? "");
            return ok(null);
        }
        if (route === "/api/block/deleteBlock") {
            const index = blocks.findIndex((b) => b.id === body.id);
            if (index >= 0) blocks.splice(index, 1);
            return ok(null);
        }
        if (route === "/api/attr/setBlockAttrs") return ok();
        if (route === "/api/attr/getBlockAttrs") return ok({});
        return ok();
    };
    return { docs, blocks, calls };
}

function seedBlockedDoc(kernel: ReturnType<typeof makeKernel>, suffix: string, handEdited: string) {
    const docId = `20261218000000-doc${suffix}`;
    const blockId = `20261218000000-blk${suffix}`;
    kernel.docs.add(docId);
    kernel.blocks.push({ id: blockId, docId, attr: CHANNELS_SECTION_ATTR, markdown: handEdited });
    return { docId, blockId };
}

const CHANNELS = [{ id: "c1", type: "phone", label: "手机", value: "13800000000", isPrimary: true }] as const;

test("P-01 记账补写：通道早返回路径补记托管基线哈希且零正文写入", async () => {
    const kernel = makeKernel();
    kernel.docs.add(DOC);
    const markdown = `${channelsSectionMarkdown(CHANNELS)}\n{: ${CHANNELS_SECTION_ATTR}="1"}`;
    kernel.blocks.push({ id: BLK, docId: DOC, attr: CHANNELS_SECTION_ATTR, markdown });
    const memory = new Map<string, unknown>();
    const plugin = memoryPlugin(memory);
    const beforeWrites = kernel.calls.filter((c) => c.route === "/api/block/updateBlock" || c.route === "/api/block/insertBlock" || c.route === "/api/block/deleteBlock").length;
    await syncChannelsDocSection(DOC, CHANNELS, { strict: true, plugin });
    const afterWrites = kernel.calls.filter((c) => c.route === "/api/block/updateBlock" || c.route === "/api/block/insertBlock" || c.route === "/api/block/deleteBlock").length;
    assert.equal(afterWrites, beforeWrites, "内容一致不得写入正文");
    const hashes = await loadManagedSectionHashes(plugin);
    assert.equal(hashes.hashes[`${DOC}::${CHANNELS_SECTION_ATTR}`], computeManagedSectionHash(channelsSectionMarkdown(CHANNELS)), "channels 早返回必须补记基线哈希");
});

test("P-01 单块提示持久化 pending-review 且同文档同版本只提醒一次", async () => {
    const kernel = makeKernel();
    const { docId, blockId } = seedBlockedDoc(kernel, "0001", `${channelsSectionMarkdown(CHANNELS)}\n- 用户手写：仅工作日上午联系\n{: ${CHANNELS_SECTION_ATTR}="1"}`);
    const handEdited = kernel.blocks[0].markdown;
    const memory = new Map<string, unknown>();
    const plugin = memoryPlugin(memory);
    const cards: Array<Record<string, any>> = [];
    const originalCard = lvNotify.card;
    (lvNotify as any).card = (opts: Record<string, any>) => { cards.push(opts); return "test-card"; };
    try {
        await assert.rejects(
            () => syncChannelsDocSection(docId, CHANNELS, { strict: true, plugin }),
            (error: unknown) => error instanceof ManagedSectionUserEditError && error.reason === "unverifiable",
        );
        assert.equal(cards.length, 1, "首次未判定区块提醒一次");
        const store = await loadManagedSectionReviewStore(plugin);
        const pending = store.pending[`${docId}::${CHANNELS_SECTION_ATTR}`];
        assert.ok(pending, "必须持久化 pending-review 条目");
        assert.equal(pending.actualMarkdown, handEdited);
        assert.ok(pending.expectedMarkdown.includes("13800000000"), "模板侧保存最新模板文本");
        assert.equal(pending.version, CONTACTS_PLUGIN_VERSION);
        assert.equal(store.notified[docId], CONTACTS_PLUGIN_VERSION);
        assert.equal(kernel.blocks.find((b) => b.id === blockId)?.markdown, handEdited, "不得覆盖用户原文");

        await assert.rejects(
            () => syncChannelsDocSection(docId, CHANNELS, { strict: true, plugin }),
            (error: unknown) => error instanceof ManagedSectionUserEditError,
        );
        assert.equal(cards.length, 1, "同文档同插件版本不得重复提醒");
    } finally {
        (lvNotify as any).card = originalCard;
    }
    assert.equal(await claimManagedSectionReminder(plugin, "20261218000000-doc0002", CONTACTS_PLUGIN_VERSION), true);
    assert.equal(await claimManagedSectionReminder(plugin, "20261218000000-doc0002", CONTACTS_PLUGIN_VERSION), false);
    assert.equal(await claimManagedSectionReminder(plugin, "20261218000000-doc0002", `${CONTACTS_PLUGIN_VERSION}-next`), true, "新插件版本可再次提醒");
});

test("P-01 批量同步聚合成一张计数卡并带复核入口", async () => {
    const kernel = makeKernel();
    const handEdited = `${channelsSectionMarkdown(CHANNELS)}\n- 用户手写：保留我\n{: ${CHANNELS_SECTION_ATTR}="1"}`;
    const targets = ["0101", "0102", "0103"].map((suffix) => seedBlockedDoc(kernel, suffix, handEdited).docId);
    const memory = new Map<string, unknown>();
    const plugin = memoryPlugin(memory);
    const cards: Array<Record<string, any>> = [];
    const originalCard = lvNotify.card;
    (lvNotify as any).card = (opts: Record<string, any>) => { cards.push(opts); return "test-card"; };
    try {
        await runManagedSectionBlockedBatch(plugin, async () => {
            for (const docId of targets) {
                await assert.rejects(() => syncChannelsDocSection(docId, CHANNELS, { strict: true, plugin }));
            }
        });
        assert.equal(cards.length, 1, "批量同步只应弹 1 张聚合卡");
        assert.equal(cards[0].title, "受控区块待核对");
        assert.match(String(cards[0].message), /3 个受控区块待核对/);
        assert.match(String(cards[0].message), /3 篇人物文档/);
        assert.equal(cards[0].actions?.[0]?.label, "打开批量复核");
        const store = await loadManagedSectionReviewStore(plugin);
        assert.equal(Object.keys(store.pending).length, 3);
        for (const docId of targets) assert.equal(store.notified[docId], CONTACTS_PLUGIN_VERSION);

        await runManagedSectionBlockedBatch(plugin, async () => {
            for (const docId of targets) {
                await assert.rejects(() => syncChannelsDocSection(docId, CHANNELS, { strict: true, plugin }));
            }
        });
        assert.equal(cards.length, 1, "同版本再次批量同步不得重新刷屏");
    } finally {
        (lvNotify as any).card = originalCard;
    }
});

test("P-01 批量复核保留我的原文：只记当前内容指纹，不改 Markdown，清除未判定标记", async () => {
    const kernel = makeKernel();
    const handEdited = `${channelsSectionMarkdown(CHANNELS)}\n- 用户手写：保留我\n{: ${CHANNELS_SECTION_ATTR}="1"}`;
    const { docId, blockId } = seedBlockedDoc(kernel, "0201", handEdited);
    const memory = new Map<string, unknown>();
    const plugin = memoryPlugin(memory);
    await assert.rejects(() => syncChannelsDocSection(docId, CHANNELS, { strict: true, plugin }));
    const pending = await listPendingManagedSections(plugin);
    assert.equal(pending.length, 1);
    const writesBefore = kernel.calls.filter((c) => ["/api/block/updateBlock", "/api/block/insertBlock", "/api/block/appendBlock", "/api/block/deleteBlock"].includes(c.route)).length;
    await keepManagedSectionBaseline(plugin, pending[0]);
    const writesAfter = kernel.calls.filter((c) => ["/api/block/updateBlock", "/api/block/insertBlock", "/api/block/appendBlock", "/api/block/deleteBlock"].includes(c.route)).length;
    assert.equal(writesAfter, writesBefore, "保留原文不得发起任何正文写请求");
    assert.equal(kernel.blocks.find((b) => b.id === blockId)?.markdown, handEdited, "用户 Markdown 原文必须原样保留");
    assert.equal(await getManagedSectionHash(plugin, docId, CHANNELS_SECTION_ATTR), computeManagedSectionHash(handEdited), "以当前原文哈希建立基线");
    assert.equal((await listPendingManagedSections(plugin)).length, 0, "判定后清除 pending 标记");
});

test("P-01 批量复核采用最新模板：forceAdoptHash 写回模板并更新指纹", async () => {
    const kernel = makeKernel();
    const handEdited = `${channelsSectionMarkdown(CHANNELS)}\n- 用户手写：保留我\n{: ${CHANNELS_SECTION_ATTR}="1"}`;
    const { docId, blockId } = seedBlockedDoc(kernel, "0301", handEdited);
    const memory = new Map<string, unknown>();
    const plugin = memoryPlugin(memory);
    await assert.rejects(() => syncChannelsDocSection(docId, CHANNELS, { strict: true, plugin }));
    const pending = await listPendingManagedSections(plugin);
    const nextChannels = [{ id: "c1", type: "phone" as const, label: "手机", value: "13900000000", isPrimary: true }];
    const person = { docId, itemId: "item-1", name: "测试", channels: nextChannels } as any;
    await adoptManagedSectionTemplate(plugin, pending[0], { person });
    const block = kernel.blocks.find((b) => b.id === blockId);
    assert.ok(block?.markdown.includes("13900000000"), "采用最新模板后应写入新模板");
    assert.ok(!block?.markdown.includes("用户手写：保留我"), "采用最新模板会重写该受控区块");
    const hash = await getManagedSectionHash(plugin, docId, CHANNELS_SECTION_ATTR);
    assert.equal(hash, computeManagedSectionHash(channelsSectionMarkdown(nextChannels)), "采用后更新托管指纹");
    assert.equal((await listPendingManagedSections(plugin)).length, 0);
    assert.ok(kernel.calls.some((c) => c.route === "/api/block/updateBlock" && c.body.id === blockId));
});

test("P-01 批量复核保留逐项反馈：单项失败不中断后续", async () => {
    const kernel = makeKernel();
    const handEdited = `${channelsSectionMarkdown(CHANNELS)}\n- 用户手写：保留我\n{: ${CHANNELS_SECTION_ATTR}="1"}`;
    const { docId, blockId } = seedBlockedDoc(kernel, "0401", handEdited);
    const memory = new Map<string, unknown>();
    const plugin = memoryPlugin(memory);
    const badDoc = "20261218000000-doc0402";
    const badKey = `${badDoc}::${CHANNELS_SECTION_ATTR}`;
    await upsertPendingManagedSection(plugin, {
        key: badKey, docId: badDoc, attrName: CHANNELS_SECTION_ATTR, sectionLabel: "多维通讯方式",
        reason: "unverifiable", expectedMarkdown: "x", actualMarkdown: "y", detectedAt: 1, version: CONTACTS_PLUGIN_VERSION,
    });
    await assert.rejects(() => syncChannelsDocSection(docId, CHANNELS, { strict: true, plugin }));
    const items = await listPendingManagedSections(plugin);
    assert.equal(items.length, 2);
    const ordered = [items.find((i) => i.docId === badDoc)!, items.find((i) => i.docId === docId)!];
    const results = await batchResolveManagedSections(plugin, ordered, "keep");
    assert.equal(results.length, 2, "批量必须逐项返回结果");
    assert.equal(results[0].ok, false);
    assert.ok(results[0].message.length > 0, "失败项保留可读原因");
    assert.equal(results[1].ok, true);
    assert.equal(kernel.blocks.find((b) => b.id === blockId)?.markdown, handEdited);
    const remaining = await listPendingManagedSections(plugin);
    assert.deepEqual(remaining.map((i) => i.key), [badKey], "成功项清除 pending，失败项保留供重试");
});

test("P-01 单条复核结果包装与 UI/服务接线静态契约", async () => {
    const docSection = read("src/services/doc-section.ts");
    const backfill = read("src/services/data-sovereignty-backfill.ts");
    const settings = read("src/components/SettingsView.svelte");
    const workbench = read("src/components/Workbench.svelte");
    assert.match(docSection, /runManagedSectionBlockedBatch/);
    assert.match(docSection, /受控区块待核对/);
    assert.match(docSection, /打开批量复核/);
    assert.match(docSection, /lvct:managed-section-review-open/);
    assert.match(backfill, /runManagedSectionBlockedBatch\(plugin/);
    assert.match(settings, /受控区块复核/);
    assert.match(settings, /data-testid="managed-section-review-panel"/);
    assert.match(settings, /data-testid="managed-section-review-feedback"/);
    assert.match(settings, /保留我的原文为基线/);
    assert.match(settings, /采用最新模板/);
    assert.match(settings, /batchResolveManagedSections/);
    assert.match(workbench, /lvct:managed-section-review-open/);
    assert.match(workbench, /consumeManagedSectionReviewOpenRequest/);
    assert.match(read("src/index.ts"), /addEventListener\("lvct:managed-section-review-open", handleOpenManagedSectionReview\)/);
    assert.equal(SECTION_HASHES_STORAGE_KEY, "managed-section-hashes.json");
    assert.equal(SECTION_REVIEW_STORAGE_KEY, "managed-section-review.json");
    const result = await resolveManagedSectionReviewItem({ loadData: async () => null, saveData: async () => {} } as any, {
        key: "x", docId: DOC, attrName: CHANNELS_SECTION_ATTR, sectionLabel: "多维通讯方式",
        reason: "unverifiable", expectedMarkdown: "", actualMarkdown: "", detectedAt: 1, version: CONTACTS_PLUGIN_VERSION,
    }, "keep");
    assert.equal(result.ok, false);
    assert.equal(result.action, "keep");
});

test("P-02 隐私遮挡状态机：显形期间点击立即重新掩盖，长按才关闭且可撤销", () => {
    assert.deepEqual(privacyShieldAfterClick(LONG_PRESS), { active: true, revealSeconds: 0, undoVisible: false });
    assert.deepEqual(privacyShieldAfterClick(revealState), { active: true, revealSeconds: PRIVACY_SHIELD_REVEAL_SECONDS, undoVisible: false });
    // 显形倒计时内再次点击（双击）只能立即重新掩盖，绝不能关闭遮挡
    const revealing = privacyShieldAfterClick({ active: true, revealSeconds: 0, undoVisible: false });
    assert.equal(revealing.active, true);
    assert.equal(revealing.revealSeconds, PRIVACY_SHIELD_REVEAL_SECONDS);
    assert.deepEqual(privacyShieldAfterClick(revealing), { active: true, revealSeconds: 0, undoVisible: false });
    // 连续双击也保持 active=true
    const doubleClick = privacyShieldAfterClick(privacyShieldAfterClick({ active: true, revealSeconds: 0, undoVisible: false }));
    assert.equal(doubleClick.active, true);
    assert.equal(doubleClick.revealSeconds, 0);

    const off = privacyShieldAfterLongPress(revealing);
    assert.deepEqual(off, { active: false, revealSeconds: 0, undoVisible: true });
    assert.deepEqual(privacyShieldAfterLongPress(off), off, "已关闭状态长按保持关闭");
    assert.deepEqual(privacyShieldAfterUndo(off), { active: true, revealSeconds: 0, undoVisible: false });
    assert.equal(privacyShieldAfterUndo(off).active, true);
    assert.deepEqual(privacyShieldAfterTick({ active: true, revealSeconds: 1, undoVisible: false }), { active: true, revealSeconds: 0, undoVisible: false });
    assert.equal(privacyShieldAfterTick(revealing).revealSeconds, PRIVACY_SHIELD_REVEAL_SECONDS - 1);
});

test("P-02 隐私盾接线：点击/长按/撤销/键盘可达，无点击直接关闭路径", () => {
    const src = read("src/components/people/PersonDetail.svelte");
    const helper = src.slice(src.indexOf("function togglePrivacyMask"), src.indexOf("async function handleCopyField"));
    assert.doesNotMatch(helper, /privacyMaskActive\s*=\s*false/, "点击路径不得直接关闭隐私遮挡");
    assert.match(src, /onpointerdown=\{handlePrivacyPointerDown\}/);
    assert.match(src, /onpointerup=\{handlePrivacyPointerUp\}/);
    assert.match(src, /onpointercancel=\{handlePrivacyPointerUp\}/);
    assert.match(src, /onclick=\{handlePrivacyClick\}/);
    assert.match(src, /onkeydown=\{handlePrivacyKeyDown\}/);
    assert.match(src, /onkeyup=\{handlePrivacyKeyUp\}/);
    assert.match(src, /aria-pressed=\{privacyMaskActive\}/);
    assert.match(src, /lvct-privacy-shield-undo/);
    assert.match(src, /privacyShieldAfterClick/);
    assert.match(src, /privacyShieldAfterLongPress/);
    assert.match(src, /privacyShieldAfterUndo/);
    assert.match(src, /detailPrivacyUndo/);
    const scss = readStyleSources();
    assert.match(scss, /\.lvct-privacy-shield-undo\s*\{/);
});

test("P-03 清键规范统一：旧备注解除与迁移回滚剥离标记均传 null", () => {
    const note = read("src/services/person-note.ts");
    const migration = read("src/services/one-doc-migration.ts");
    const blocks = read("src/api/blocks.ts");
    assert.match(note, /setBlockAttrs\(baseline\.blockId, \{ \[PERSON_NOTE_ATTR\]: null, \[PERSON_NOTE_DETACHED_ATTR\]: "1" \}\)/);
    assert.match(migration, /setBlockAttrs\(blocks\[0\]\.id, \{ \[attr\]: null \}\)/);
    assert.doesNotMatch(note, /\[PERSON_NOTE_ATTR\]: ""/);
    assert.doesNotMatch(migration, /\[attr\]: ""/);
    assert.match(blocks, /export async function setBlockAttrs\(blockId: string, attrs: Record<string, string \| null>\): Promise<void>/);
});

test("P-04 地图图层抽屉 Esc/焦点管理与画布操作说明可访问", () => {
    const src = read("src/components/people/OfflineContactsMap.svelte");
    const scss = readStyleSources();
    assert.match(src, /import \{ onDestroy, onMount, tick, untrack \} from "svelte"/);
    assert.match(src, /let layersToggleEl: HTMLButtonElement \| undefined = \$state\(\)/);
    assert.match(src, /let controlsDrawerEl: HTMLElement \| undefined = \$state\(\)/);
    assert.match(src, /bind:this=\{layersToggleEl\}/);
    assert.match(src, /bind:this=\{controlsDrawerEl\}/);
    assert.match(src, /onkeydown=\{handleControlsDrawerKeydown\}/);
    assert.match(src, /function handleMapWindowKeydown/);
    assert.match(src, /function hasBlockingOverlayAboveMap/);
    assert.match(src, /addEventListener\("keydown", handleMapWindowKeydown\)/);
    assert.match(src, /removeEventListener\("keydown", handleMapWindowKeydown\)/);
    assert.match(src, /getFocusableElements\(controlsDrawerEl\)/);
    assert.match(src, /layersDrawerOpen = false;\s*layersToggleEl\?\.focus|layersToggleEl\?\.focus\(\{ preventScroll: true \}\)/);
    assert.match(src, /event\.defaultPrevented/);
    assert.match(src, /event\.isComposing \|\| event\.keyCode === 229/);
    assert.match(src, /lvct-dialog-panel/);
    assert.match(src, /aria-describedby="lvct-map-canvas-help"/);
    assert.match(src, /id="lvct-map-canvas-help"/);
    assert.match(src, /offlineMapCanvasHelp/);
    assert.match(src, /方向键平移/);
    assert.match(scss, /\.lvct-offline-map__canvas-help\s*\{[\s\S]*?font-size:\s*12px;/);
});

test("P-11 移动粗指针下联系人列表多选框/手机号链接/隐私显形 ≥44px 且桌面不膨胀", () => {
    const scss = readStyleSources();
    const marker = scss.indexOf("Mobile-B (topic#116)");
    assert.ok(marker > 0);
    const mobileCss = scss.slice(marker);
    assert.match(mobileCss, /\.lvct-people__table-wrap input\[type="checkbox"\]\s*\{[\s\S]*?width:\s*44px\s*!important;[\s\S]*?height:\s*44px\s*!important;/);
    assert.match(mobileCss, /button\.lvct-people__privacy-reveal,\s*button\.lvct-person-card__privacy-reveal,\s*a\.lvct-person-card__meta-value\s*\{[\s\S]*?min-height:\s*44px;[\s\S]*?min-width:\s*44px;/);
    assert.match(mobileCss, /\.lvct-person-card__select\s*\{[\s\S]*?width:\s*44px\s*!important;[\s\S]*?height:\s*44px\s*!important;/);
    // 桌面基础布局不膨胀：基础选择单元格保持 30px、基础多选框保持 18px
    assert.match(scss, /\.lvct-people__table-wrap \{[\s\S]*?\.lvct-people__select-cell\s*\{[\s\S]*?width:\s*30px;/);
    assert.match(scss, /\.lvct-person-card__select\s*\{[\s\S]*?width:\s*18px;[\s\S]*?height:\s*18px;/);
    // 不污染全局类、不引入 :has(
    assert.doesNotMatch(scss, /:has\(/);
    const addedRules = mobileCss.slice(mobileCss.indexOf(".lvct-people__table-wrap input[type=\"checkbox\"]"));
    assert.doesNotMatch(addedRules.slice(0, addedRules.indexOf("button.lvct-people__privacy-reveal")), /(^|\n)\s*(?:input|button|a)\s*\{/);
});

test("i18n 词典与插件版本契约：新增键中英齐全且版本常量与 plugin.json 一致", () => {
    const zh = JSON.parse(read("public/i18n/zh-CN.json"));
    const en = JSON.parse(read("public/i18n/en.json"));
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), "zh-CN / en 键集合必须完全一致");
    assert.ok(zh.offlineMapCanvasHelp && en.offlineMapCanvasHelp);
    assert.doesNotMatch(en.offlineMapCanvasHelp, /[\u4e00-\u9fff]/);
    for (const key of ["detailPrivacyLongPressHint", "detailPrivacyClickToRemask", "detailPrivacyOffUndoHint", "detailPrivacyUndo"]) {
        assert.ok(zh[key], `zh 缺少 ${key}`);
        assert.ok(en[key], `en 缺少 ${key}`);
        assert.doesNotMatch(en[key], /[\u4e00-\u9fff]/, `en.${key} 不应含中文`);
    }
    const manifest = JSON.parse(read("plugin.json"));
    assert.equal(CONTACTS_PLUGIN_VERSION, manifest.version);
});
