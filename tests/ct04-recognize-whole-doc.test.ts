/**
 * CT-04（代码审查清单 P1）：右键菜单「识别资料（整篇文档）」不再 cloneNode(true)+innerText 同步遍历 DOM，
 * 改为走内核 exportMdContent API 异步提取 + 可取消进度提示 + 同文档节流。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { markdownToRecognizeText, parseContactText, quickFillValues } from "../src/domain/quick-fill.ts";
import { extractRecognizeTextFromDoc } from "../src/services/recognize-document.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

test("CT-04：Markdown 导出文本保守去壳后，键值/粗体/行内代码/链接/引用仍能识别", () => {
    const markdown = [
        "# 张三 13800138000",
        "**姓名**：张三",
        "手机：`13800138000`",
        "邮箱：[zhangsan@example.com](mailto:zhangsan@example.com)",
        "> 微信：wx_zhangsan",
        "网站：__https://example.com/u/zhangsan__",
        "~~生日~~：**1990-05-06**",
    ].join("\n");
    const text = markdownToRecognizeText(markdown);
    assert.ok(!text.includes("**"), "粗体标记被剥离");
    assert.ok(!text.includes("`"), "行内代码标记被剥离");
    assert.ok(!text.includes("mailto:"), "Markdown 链接只保留可见文字");
    assert.ok(!/^#\s/m.test(text), "标题前缀被剥离");
    const parsed = parseContactText(text);
    assert.ok(quickFillValues(parsed, "name").includes("张三"));
    assert.ok(quickFillValues(parsed, "phone").includes("13800138000"));
    assert.ok(quickFillValues(parsed, "email").includes("zhangsan@example.com"));
    assert.ok(quickFillValues(parsed, "wechat").includes("wx_zhangsan"));
    assert.ok(quickFillValues(parsed, "website").includes("https://example.com/u/zhangsan"));
    assert.ok(quickFillValues(parsed, "birthday").includes("1990-05-06"));
});

test("CT-04：整篇文档走一次 exportMdContent API 提取；取消前不发起，等待中取消返回 cancelled 且不产出文本", async () => {
    const calls: Array<{ docId: string; signal?: AbortSignal }> = [];
    const docId = "20261220000000-doc0001";
    const content = ["姓名：李四", "手机：13900139000", "邮箱：lisi@example.com"].join("\n");
    const fetched = await extractRecognizeTextFromDoc(docId, async (id, options) => {
        calls.push({ docId: id, signal: options?.signal });
        return { hPath: "/笔记/李四", content };
    });
    assert.deepEqual(calls.map((call) => call.docId), [docId], "整篇文档只发起一次导出请求，不按块/不遍历 DOM");
    assert.equal(fetched.cancelled, false);
    assert.ok(fetched.text.includes("姓名：李四"));
    const parsed = parseContactText(fetched.text);
    assert.ok(quickFillValues(parsed, "name").includes("李四"));
    assert.ok(quickFillValues(parsed, "phone").includes("13900139000"));

    // 已取消：不发起请求
    const aborted = new AbortController();
    aborted.abort();
    let preAbortedCalls = 0;
    const cancelledBefore = await extractRecognizeTextFromDoc(
        docId,
        async () => { preAbortedCalls += 1; return { content }; },
        { signal: aborted.signal },
    );
    assert.deepEqual(cancelledBefore, { text: "", cancelled: true });
    assert.equal(preAbortedCalls, 0, "取消后不得发起导出请求");

    // 等待中取消：即使底层请求随后返回内容，也不得产出可识别文本（调用方据此不打开弹窗）
    const mid = new AbortController();
    let release: (value: { content: string }) => void = () => {};
    let seenSignal: AbortSignal | undefined;
    const pending = extractRecognizeTextFromDoc(
        docId,
        (_id, options) => {
            seenSignal = options?.signal;
            return new Promise<{ content: string }>((resolve) => { release = resolve; });
        },
        { signal: mid.signal },
    );
    assert.equal(seenSignal, mid.signal, "AbortSignal 必须透传给导出调用");
    mid.abort();
    release({ content });
    const cancelledDuring = await pending;
    assert.deepEqual(cancelledDuring, { text: "", cancelled: true });
});

test("CT-04：接线检查——右键整篇识别不再 cloneNode/innerText，先弹可取消进度并走 API，同文档节流", () => {
    const ui = read("src/panels/ui-coordinator.ts");
    assert.ok(!ui.includes(".cloneNode("), "ui-coordinator 不再 cloneNode 整棵 protyle 树");
    assert.ok(!ui.includes(".innerText"), "ui-coordinator 不再同步读取 innerText");

    const menuStart = ui.indexOf('id: "lvct-recognize-doc"');
    const menuEnd = ui.indexOf("onProtyleEvent(", menuStart);
    const menu = ui.slice(menuStart, menuEnd);
    assert.match(menu, /void this\.recognizeWholeDocument\(rootId\)/);
    assert.ok(!menu.includes("openRecognizeDialog"), "菜单回调不再同步抽取文本后直开弹窗");

    const methodStart = ui.indexOf("async recognizeWholeDocument(");
    const methodEnd = ui.indexOf("async openRecognizeDialog(", methodStart);
    assert.ok(methodStart > 0 && methodEnd > methodStart, "recognizeWholeDocument 实现应可定位");
    const method = ui.slice(methodStart, methodEnd);
    assert.match(method, /if \(inFlight\.has\(rootDocId\)\) return;/, "同文档在途提取必须节流");
    assert.match(method, /const controller = typeof AbortController === "function" \? new AbortController\(\) : null;/);
    const progressAt = method.indexOf("lvNotify.capsule({");
    const extractAt = method.indexOf("await extractRecognizeTextFromDoc(rootDocId");
    assert.ok(progressAt > 0 && extractAt > progressAt, "必须先弹进度提示，再异步提取");
    assert.match(method.slice(progressAt, extractAt), /duration: 0,[\s\S]*?action: \{[\s\S]*?label: this\.i18n\?\.\["toast\.recognizeDocCancel"\] \?\? "取消",[\s\S]*?onClick: cancel,/);
    assert.match(method, /extractRecognizeTextFromDoc\(rootDocId, fetchDocMarkdown, controller \? \{ signal: controller\.signal \} : undefined\)/);
    assert.match(method, /try \{ controller\?\.abort\(\); \} catch \{\}/);
    assert.match(method, /if \(cancelled \|\| extraction\.cancelled \|\| !this\.isLifecycleActive\(lifecycleToken\)\) return;/);
    assert.match(method, /await this\.openRecognizeDialog\(extraction\.text, rootDocId\)/);
    assert.match(method, /inFlight\.delete\(rootDocId\)/);

    const service = read("src/services/recognize-document.ts");
    assert.match(service, /import \{ markdownToRecognizeText \} from "\.\.\/domain\/quick-fill"/);
    assert.match(service, /if \(options\.signal\?\.aborted\) return \{ text: "", cancelled: true \};/);
    assert.match(service, /const exported = await fetchMarkdown\(docId, options\.signal \? \{ signal: options\.signal \} : undefined\);/);
    assert.match(ui, /import \{ fetchDocMarkdown, inspectSelectionSourceContext \} from "\.\.\/api\/blocks";/);

    const blocks = read("src/api/blocks.ts");
    const fetchStart = blocks.indexOf("export async function fetchDocMarkdown(");
    const fetchEnd = blocks.indexOf("export async function upsertMarkedBlock(", fetchStart);
    const fetchFn = blocks.slice(fetchStart, fetchEnd);
    assert.match(fetchFn, /fetchDocMarkdown\(docId: string, options\?: \{ signal\?: AbortSignal \}\)/);
    assert.match(fetchFn, /kernelPost\("\/api\/export\/exportMdContent", \{ id: docId \}, \{/);
    assert.match(fetchFn, /\.\.\.\(options\?\.signal \? \{ signal: options\.signal \} : \{\}\),/);
});
