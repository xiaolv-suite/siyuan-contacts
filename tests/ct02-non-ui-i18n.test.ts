/**
 * CT-02（代码审查清单 P1）：非 UI 层硬编码中文用户可见文案 -> 运行时词典 + error-code 映射。
 * 覆盖：facade 通知卡/活动流水、右键菜单 label、雷切首页、api/client 与 api/blocks 报错、
 * doc-section 受控区块文案、ai-extract 候选错误、PersonEditDialog 确认框。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { configureContactsI18n, errorI18nKey, t, tError } from "../src/shared/i18n-runtime.ts";
import { contactMenuLabels } from "../src/panels/menu-labels.ts";
import { buildRaikiriReadResult, raikiriHomeModuleInfo } from "../src/panels/raikiri-widget.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const en = JSON.parse(read("public/i18n/en.json")) as Record<string, string>;
const zh = JSON.parse(read("public/i18n/zh-CN.json")) as Record<string, string>;
const CJK = /[\u3400-\u9fff]/;

function placeholders(value: string): string {
    const tokens: string[] = [];
    for (const match of value.matchAll(/\{\{?[a-zA-Z0-9_]+\}?\}/g)) tokens.push(match[0]);
    for (const match of value.matchAll(/\$\{[a-zA-Z0-9_]+\}/g)) tokens.push(match[0]);
    return tokens.sort().join("|");
}

function collectNonUiKeys(): Map<string, string> {
    const files = [
        "src/panels/ui-coordinator.ts", "src/panels/menu-labels.ts", "src/panels/raikiri-widget.ts",
        "src/services/contact-facade-methods.ts", "src/services/doc-section.ts", "src/services/ai-extract.ts",
        "src/api/client.ts", "src/api/blocks.ts", "src/bridge/external-bridge.ts", "src/services/external-bridge.ts",
    ];
    const keys = new Map<string, string>();
    const push = (key: string, fallback: string) => {
        if (!keys.has(key)) keys.set(key, fallback);
    };
    for (const file of files) {
        const source = read(file);
        let m: RegExpExecArray | null;
        const reRuntime = /runtimeText\(\s*"([^"]+)"\s*,\s*"((?:\\.|[^"\\])*)"/g;
        while ((m = reRuntime.exec(source))) push(m[1], m[2]);
        const reError = /tError\(\s*"([^"]+)"\s*,\s*"((?:\\.|[^"\\])*)"/g;
        while ((m = reError.exec(source))) push(errorI18nKey(m[1]), m[2]);
        if (file.endsWith("raikiri-widget.ts")) {
            const reTr = /\btr\(\s*"([^"]+)"\s*,\s*"((?:\\.|[^"\\])*)"/g;
            while ((m = reTr.exec(source))) push(m[1], m[2]);
        }
        if (file.endsWith("menu-labels.ts")) {
            const reTr = /translateText\(\s*i18n,\s*"([^"]+)",\s*"((?:\\.|[^"\\])*)"/g;
            while ((m = reTr.exec(source))) push(m[1], m[2]);
        }
        if (file.endsWith("ui-coordinator.ts")) {
            const reI18n = /this\.i18n\?\.\["([^"]+)"\]\s*\?\?\s*"((?:\\.|[^"\\])*)"/g;
            while ((m = reI18n.exec(source))) push(m[1], m[2]);
        }
    }
    return keys;
}

test("CT-02：非 UI 层引用的每个词典键在 zh-CN / en 中齐全、非空、占位符一致且英文不含中文", () => {
    const keys = collectNonUiKeys();
    assert.ok(keys.size >= 270, `非 UI 层 i18n 键数量异常：${keys.size}`);
    const missingEn: string[] = [];
    const missingZh: string[] = [];
    for (const [key, fallback] of keys) {
        if (typeof en[key] !== "string" || !en[key].trim()) missingEn.push(key);
        if (typeof zh[key] !== "string" || !zh[key].trim()) missingZh.push(key);
        if (typeof en[key] === "string" && CJK.test(en[key])) assert.fail(`en 含中文：${key} => ${en[key]}`);
        if (typeof zh[key] === "string" && key !== "ui.listSeparator" && key !== "captureFromNote") {
            assert.equal(zh[key], fallback, `zh 与代码内中文回退不一致：${key}`);
        }
        if (typeof en[key] === "string" && typeof zh[key] === "string") {
            assert.equal(placeholders(en[key]), placeholders(zh[key]), `占位符不一致：${key}`);
        }
    }
    assert.deepEqual(missingEn, [], "en.json 缺少非 UI 层引用的键");
    assert.deepEqual(missingZh, [], "zh-CN.json 缺少非 UI 层引用的键");
    assert.equal(Object.keys(en).length, Object.keys(zh).length, "两本词典键总数一致");

    // 新增核心分段抽查：错误码、菜单、雷切、受控区块、AI 候选
    for (const prefix of ["err.admission.", "err.blocks.", "err.client.", "err.docSection.", "err.facade.", "facade.", "menu.", "raikiri", "docSection.", "aiCandidate.", "toast.recognizeDoc"]) {
        const matched = [...keys.keys()].filter((key) => key.startsWith(prefix));
        assert.ok(matched.length > 0, `缺少 ${prefix} 段键`);
        for (const key of matched) assert.ok(en[key] && zh[key], `${prefix} 键未双语对齐：${key}`);
    }
});

test("CT-02：en 运行时下核心消息、菜单与雷切首页文案不出现中文；未注入词典时回退原中文", () => {
    try {
        configureContactsI18n(en);
        assert.equal(errorI18nKey("workspaceNotReady"), "err.workspaceNotReady");
        assert.equal(tError("workspaceNotReady", "人脉工作空间尚未初始化"), "Contacts workspace has not been initialized yet");
        assert.ok(!CJK.test(tError("workspaceNotReady", "人脉工作空间尚未初始化")));
        for (const code of ["admission.notVerified", "client.notebookExists", "blocks.docIdentityUnverified", "docSection.sectionUserEdited", "facade.avatarRollbackFailed"]) {
            assert.ok(en[errorI18nKey(code)], `error-code 缺少词典键映射：${code}`);
            assert.ok(!CJK.test(tError(code, "回退文案")), `错误码 ${code} 的 en 文案含中文`);
        }
        const title = t("facade.activityTitle", "与 {name} {action}", {
            name: "Alice",
            action: t("facade.action.call", "电话沟通"),
        });
        assert.equal(title, "Interaction with Alice: Phone call");
        assert.ok(!CJK.test(title));
        const greeting = t("facade.recordedInteraction", "已记录与「{name}」的互动", { name: "Alice" });
        assert.ok(!CJK.test(greeting) && greeting.includes("Alice"));

        const labels = contactMenuLabels(en);
        const renderedMenu = [labels.captureFromNote, labels.recordInteraction, labels.recognizeSelection(12), labels.recognizeDocument];
        for (const label of renderedMenu) {
            assert.ok(label && !CJK.test(label), `en 菜单文案含中文：${label}`);
        }
        assert.match(labels.recordInteraction, /Record an interaction/);
        assert.match(labels.recognizeSelection(12), /12/);
        assert.match(labels.recognizeDocument, /whole document/);

        const info = raikiriHomeModuleInfo(en);
        const infoStrings = [info.title, info.category, info.description, info.sourceName, info.notInitializedLabel,
            info.todayBirthdayLabel(2), info.weekBirthdayLabel(3), info.followUpLabel(1), info.overdueLabel(2),
            info.allReadyLabel, info.allReadyValue, info.noDataLabel];
        for (const value of infoStrings) assert.ok(value && !CJK.test(value), `en 雷切模块文案含中文：${value}`);
        const ready = buildRaikiriReadResult(en, null);
        assert.ok(!CJK.test(ready.title));
        for (const item of ready.items) {
            assert.ok(!CJK.test(item.label) && !CJK.test(item.value ?? ""));
        }
        const populated = buildRaikiriReadResult(en, {
            birthdays: [{ bucket: "today", person: { name: "Alice" } }, { bucket: "week", person: { name: "Bob" } }],
            followUps: [{ item: { status: "open", title: "Call Bob" }, person: { name: "Bob" } }],
            actions: [{ bucket: "overdue", person: { name: "Carol" } }],
        });
        assert.equal(populated.title, info.title);
        assert.equal(populated.items.length, 4);
        for (const item of populated.items) {
            assert.ok(!CJK.test(item.label), `en 雷切条目 label 含中文：${item.label}`);
            assert.ok(!CJK.test(item.value ?? ""), `en 雷切条目 value 含中文：${item.value}`);
        }
        assert.match(populated.items[0].label, /\(1\)/);
    } finally {
        configureContactsI18n(undefined);
    }

    // 未注入词典（旧宿主/单测）回退原中文，不破坏既有行为
    assert.equal(tError("workspaceNotReady", "人脉工作空间尚未初始化"), "人脉工作空间尚未初始化");
    assert.equal(t("appName", "小驴人脉"), "小驴人脉");
    assert.equal(contactMenuLabels(undefined).recordInteraction, "👥 小驴人脉：记一笔互动");
    assert.equal(contactMenuLabels(zh).recognizeDocument, "小驴人脉：识别资料（整篇文档）");
});

test("CT-02：PersonEditDialog 新增确认/错误键双语齐全，组件内 en 不含中文", () => {
    const keys = [
        "personEditDiscardDraftTitle", "personEditDiscardDraftMsg", "personEditDiscardDraftConfirm", "personEditContinueEditing",
        "personEditRemoveOrgTitle", "personEditRemoveOrgMsg", "personEditRemoveOrgNeedReread", "personEditRemoveOrgStillExists", "personEditOrgRemoved",
        "common.cancel", "common.delete",
    ];
    for (const key of keys) {
        assert.equal(typeof zh[key], "string", `zh-CN.json 缺少 ${key}`);
        assert.equal(typeof en[key], "string", `en.json 缺少 ${key}`);
        assert.ok(zh[key].trim().length > 0 && en[key].trim().length > 0, `${key} 为空`);
        assert.ok(!CJK.test(en[key]), `${key} 英文含中文：${en[key]}`);
    }
    const dialog = read("src/components/people/PersonEditDialog.svelte");
    assert.match(dialog, /text\("personEditRemoveOrgMsg", "确定删除「\{org\}」的这段组织经历吗？/);
    assert.match(dialog, /confirmLabel: text\("common\.delete", "删除"\)/);
    assert.match(dialog, /cancelLabel: text\("common\.cancel", "取消"\)/);
    assert.ok(!/confirmLabel:\s*"删除"/.test(dialog), "确认框标签不得再硬编码中文");
});

test("CT-02：接线检查——入口注入词典、菜单/雷切/错误与通知统一走 i18n 通道", () => {
    const index = read("src/index.ts");
    const onloadStart = index.indexOf("async onload()");
    assert.match(index.slice(onloadStart, onloadStart + 400), /configureContactsI18n\(this\.i18n\)/);

    const ui = read("src/panels/ui-coordinator.ts");
    assert.match(ui, /const labels = contactMenuLabels\(this\.i18n\);/);
    const menuStart = ui.indexOf("onMenuContent(");
    const menuEnd = ui.indexOf("onProtyleEvent(", menuStart);
    const menu = ui.slice(menuStart, menuEnd);
    assert.equal((menu.match(/label: labels\./g) ?? []).length, 4, "四个右键菜单项 label 均来自 i18n 参数");
    assert.ok(!/label:\s*"[^"]*[\u4e00-\u9fff]/.test(menu), "右键菜单不得再硬编码中文 label");
    assert.match(ui, /runtimeText\("facade\.activityTitle"|runtimeText\("ui\.notifyTitle"/);

    const raikiri = read("src/panels/raikiri-widget.ts");
    assert.match(raikiri, /export function buildRaikiriReadResult/i);
    assert.ok(!/title:\s*"[^"]*[\u4e00-\u9fff]/.test(raikiri), "雷切模块静态 title 不得绕过 i18n 硬编码中文");
    assert.ok(!/label:\s*`[^`]*[\u4e00-\u9fff]/.test(raikiri), "雷切条目 label 不得绕过 i18n 硬编码中文");

    const facade = read("src/services/contact-facade-methods.ts");
    assert.match(facade, /runtimeText\("facade\.activityTitle", "与 \{name\} \{action\}"/);
    assert.match(facade, /source: runtimeText\("appName", "小驴人脉"\)/);
    assert.ok(!/title:\s*`与 \$\{name\} \$\{actionLabel\}`/.test(facade), "活动流水标题不得再硬编码中文模板");
    assert.ok(!facade.includes("logCheckinEventSafely"), "facade 打卡写入已统一走对账服务");

    const client = read("src/api/client.ts");
    assert.ok((client.match(/tError\("client\./g) ?? []).length >= 15, "client.ts 用户可见报错应走 error-code 词典映射");
    assert.ok((client.match(/tError\("admission\./g) ?? []).length >= 25, "写入准入报错应走 error-code 词典映射");
    assert.ok(!/throw new Error\("[^"]*[\u4e00-\u9fff]/.test(client), "client.ts 不应再有裸中文 Error");
    assert.ok(!/throw new KernelProtocolError\([^,]+, "[^"]*[\u4e00-\u9fff]/.test(client), "client.ts 协议报错走词典映射");

    const blocks = read("src/api/blocks.ts");
    assert.ok((blocks.match(/tError\("blocks\./g) ?? []).length >= 50, "blocks.ts 报错应走 error-code 词典映射");
    assert.ok(!/throw new Error\("[^"]*[\u4e00-\u9fff]/.test(blocks), "blocks.ts 不应再有裸中文 Error");
    assert.match(blocks, /tError\("client\.invalidDocId", "docId 不是合法的思源 ID"\)/);

    const docSection = read("src/services/doc-section.ts");
    assert.match(docSection, /tError\("docSection\.sectionUnverifiable"/);
    assert.match(docSection, /tError\("docSection\.sectionUserEdited"/);
    assert.match(docSection, /runtimeText\("docSection\.batchBlockedMessage"/);

    const aiExtract = read("src/services/ai-extract.ts");
    assert.ok((aiExtract.match(/runtimeText\("aiCandidate\./g) ?? []).length >= 14, "ai-extract 候选错误应走词典");
    assert.ok(!/candidate\.error\s*=\s*"[^"]*[\u4e00-\u9fff]/.test(aiExtract), "ai-extract 不应再直接硬编码中文候选错误");
});
