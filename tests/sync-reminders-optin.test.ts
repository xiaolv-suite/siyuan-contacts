import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { DEFAULT_VIEW_PREFERENCES, normalizeViewPreferences } from "../src/domain/preferences.ts";
import { decodeViewPreferences } from "../src/domain/preferences-concurrency.ts";
import { readViewPreferences } from "../src/data/preferences.ts";
import { SETTINGS_STORAGE_KEY } from "../src/domain/model.ts";
import { pushOccasionsToCheckin, resetSessionSyncedOccasionKeys } from "../src/bridge/checkin.ts";
import {
    dismissSyncOptInNotice,
    isSyncOptInNoticeDismissed,
    loadSyncReminderLog,
    recordCheckinSyncResult,
    recordHomeSyncResult,
    recordIcsExport,
    rememberSyncOptInSeed,
    readSyncOptInSeed,
    SYNC_REMINDER_LOG_STORAGE_KEY,
} from "../src/data/sync-reminder-log.ts";
import { normalizeSyncReminderLog } from "../src/domain/sync-reminders.ts";
import { attachDialogLayerClass, resolveDialogLayerElement } from "../src/shared/modal-host.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import type { Plugin } from "siyuan";

const ROOT = path.resolve(import.meta.dirname, "..");

function installLocalStorage(): { clear(): void } {
    const map = new Map<string, string>();
    const storage = {
        getItem(key: string) { return map.has(key) ? map.get(key)! : null; },
        setItem(key: string, value: string) { map.set(key, String(value)); },
        removeItem(key: string) { map.delete(key); },
    };
    (globalThis as any).localStorage = storage;
    return { clear: () => map.clear() };
}

function makeContact(docId: string, name: string, extra: Partial<ContactSummary> = {}): ContactSummary {
    return {
        docId,
        itemId: `item-${docId}`,
        name,
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: extra.birthday ?? "",
        isLunar: extra.isLunar ?? false,
        group: "",
        tags: [],
        relatedItemIds: [],
        ...extra,
    };
}

test("D6 偏好默认：新装 opt-in 关闭、显式取值保留、旧偏好缺字段按老用户 true 迁移", () => {
    assert.equal(DEFAULT_VIEW_PREFERENCES.syncOccasionsToCheckin, false);
    assert.equal(normalizeViewPreferences({}).syncOccasionsToCheckin, false);
    assert.equal(normalizeViewPreferences({ syncOccasionsToCheckin: true }).syncOccasionsToCheckin, true);
    assert.equal(normalizeViewPreferences({ syncOccasionsToCheckin: false }).syncOccasionsToCheckin, false);
    assert.equal(normalizeViewPreferences({}, { legacyImplicitSyncOptIn: true }).syncOccasionsToCheckin, true);
    assert.equal(
        decodeViewPreferences({ schemaVersion: 1, peopleSort: "recent" }, { legacyImplicitSyncOptIn: true }).syncOccasionsToCheckin,
        true,
    );
    assert.equal(
        decodeViewPreferences({ schemaVersion: 1, peopleSort: "recent", syncOccasionsToCheckin: false }, { legacyImplicitSyncOptIn: true }).syncOccasionsToCheckin,
        false,
    );
});

test("D6 读取偏好：旧安装缺文件/缺字段保留 true；首装新用户默认 false 且初始化设置后不被误判", async () => {
    const storage = installLocalStorage();
    try {
        storage.clear();
        const legacyPlugin = {
            data: {},
            async loadData(key: string) {
                return key === SETTINGS_STORAGE_KEY ? { schemaVersion: 1 } : null;
            },
            async saveData() {},
        } as unknown as Plugin;
        assert.equal((await readViewPreferences(legacyPlugin)).syncOccasionsToCheckin, true);

        storage.clear();
        const newPlugin = {
            data: {},
            async loadData() { return null; },
            async saveData() {},
        } as unknown as Plugin;
        assert.equal((await readViewPreferences(newPlugin)).syncOccasionsToCheckin, false);
        assert.equal(readSyncOptInSeed(), "new");

        // 新装后续完成工作区初始化（出现 settings 文件）仍不应被识别成老用户
        const initializedNewPlugin = {
            data: {},
            async loadData(key: string) {
                return key === SETTINGS_STORAGE_KEY ? { schemaVersion: 1 } : null;
            },
            async saveData() {},
        } as unknown as Plugin;
        assert.equal((await readViewPreferences(initializedNewPlugin)).syncOccasionsToCheckin, false);

        // 已落盘的旧偏好缺字段：即使本机有 "new" 种子也按旧文件缺失字段迁移为 true
        const legacyFilePlugin = {
            data: {},
            async loadData() { return { schemaVersion: 1, peopleSort: "recent" }; },
            async saveData() {},
        } as unknown as Plugin;
        assert.equal((await readViewPreferences(legacyFilePlugin)).syncOccasionsToCheckin, true);

        // 显式取值原样保留
        const explicitTrue = {
            data: {},
            async loadData() { return { schemaVersion: 1, syncOccasionsToCheckin: true }; },
            async saveData() {},
        } as unknown as Plugin;
        const explicitFalse = {
            data: {},
            async loadData() { return { schemaVersion: 1, syncOccasionsToCheckin: false }; },
            async saveData() {},
        } as unknown as Plugin;
        assert.equal((await readViewPreferences(explicitTrue)).syncOccasionsToCheckin, true);
        assert.equal((await readViewPreferences(explicitFalse)).syncOccasionsToCheckin, false);
    } finally {
        delete (globalThis as any).localStorage;
    }
});

test("D6 打卡推送真实结果：已有事项读取失败终止、失败计数、无新增仍如实 ok", async () => {
    const origWindow = (globalThis as any).window;
    try {
        resetSessionSyncedOccasionKeys();
        const pushed: string[] = [];
        (globalThis as any).window = {
            siyuanCheckin: {
                protocol: 5,
                capabilities: ["occasions.read", "occasions.write"],
                queryOccasions: () => { throw new Error("disk busy"); },
                addOccasionQuick: async (text: string) => { pushed.push(text); return { ok: true }; },
            },
        };
        const readFailed = await pushOccasionsToCheckin({
            enabled: true,
            contacts: [makeContact("20261216000000-abcdef1", "张三", { birthday: "1995-03-15" })],
        });
        assert.equal(readFailed.ok, false);
        assert.equal(readFailed.skipped, "read_failed");
        assert.equal(pushed.length, 0, "读取已有事项失败时不得继续推送导致重复建项");

        (globalThis as any).window = {
            siyuanCheckin: {
                protocol: 5,
                capabilities: ["occasions.read", "occasions.write"],
                queryOccasions: () => [],
                addOccasionQuick: async () => ({ ok: false }),
            },
        };
        const writeFailed = await pushOccasionsToCheckin({
            enabled: true,
            contacts: [makeContact("20261216000000-abcdef2", "李四", { birthday: "1992-08-08" })],
        });
        assert.equal(writeFailed.ok, false);
        assert.equal(writeFailed.failed, 1);
        assert.equal(writeFailed.birthdaysSynced, 0);

        resetSessionSyncedOccasionKeys();
        (globalThis as any).window = {
            siyuanCheckin: {
                protocol: 5,
                capabilities: ["occasions.read", "occasions.write"],
                queryOccasions: () => [{ id: "occ-1", title: "每年 08-08 ((20261216000000-abcdef2 '李四')) 李四的生日 提前7天提醒", contextBlockId: "20261216000000-abcdef2" }],
                addOccasionQuick: async () => ({ ok: true }),
            },
        };
        const existingOnly = await pushOccasionsToCheckin({
            enabled: true,
            contacts: [makeContact("20261216000000-abcdef2", "李四", { birthday: "1992-08-08" })],
        });
        assert.equal(existingOnly.ok, true, "无新增且无失败应如实为 ok（已同步 0 条）");
        assert.equal(existingOnly.failed, 0);
        assert.equal(existingOnly.birthdaysSynced, 0);
    } finally {
        (globalThis as any).window = origWindow;
        resetSessionSyncedOccasionKeys();
    }
});

test("D6 facade 同步失败不冒充成功：严格读、read_failed 分支与本地状态写入契约", () => {
    const facade = fs.readFileSync(path.join(ROOT, "src/services/contact-facade-methods.ts"), "utf8");
    assert.match(facade, /syncOccasionsToCheckin\(this: any,[\s\S]*syncOccasionsToCheckin === true/);
    assert.match(facade, /loadAnniversaryStoreStrict\(this\)/);
    assert.match(facade, /let readFail = \{ synced: 0, failed: 0, skipped: "read_failed" \}|const readFail = \{ synced: 0, failed: 0, skipped: "read_failed" \}/);
    assert.match(facade, /skipped: "read_failed"/);
    assert.match(facade, /recordCheckinSyncResult\(/);
    assert.match(facade, /recordHomeSyncResult\(/);
    assert.doesNotMatch(facade, /this\.listContacts\(\)\.catch\(\(\) => \[\] as ContactSummary\[\]\)/);
    const index = fs.readFileSync(path.join(ROOT, "src/index.ts"), "utf8");
    assert.match(index, /this\.viewPreferences\.syncOccasionsToCheckin === true/);
    assert.doesNotMatch(index, /this\.viewPreferences\.syncOccasionsToCheckin !== false/);
});

test("D6 设备本地状态：仅保存统计/时间/文件名，容错解析且迁移提示可关闭", () => {
    installLocalStorage();
    try {
        recordCheckinSyncResult({ ok: true, birthdaysSynced: 2, anniversariesPushed: 1, failed: 0 });
        recordHomeSyncResult({ synced: 3, failed: 0 });
        recordIcsExport("小驴人脉_全量纪念日_2026-12-16.ics");
        const log = loadSyncReminderLog();
        assert.equal(log.checkin?.birthdays, 2);
        assert.equal(log.checkin?.anniversaries, 1);
        assert.equal(log.home?.synced, 3);
        assert.equal(log.ics?.filename, "小驴人脉_全量纪念日_2026-12-16.ics");
        const raw = (globalThis as any).localStorage.getItem(SYNC_REMINDER_LOG_STORAGE_KEY) as string;
        assert.ok(raw.length < 600, "设备本地同步状态应有界且不含大字段");
        assert.doesNotMatch(raw, /张三|13800138000|1990-01-01/);

        assert.deepEqual(normalizeSyncReminderLog("broken"), { checkin: null, home: null, ics: null });
        assert.equal(normalizeSyncReminderLog({ checkin: { at: "not-a-date", birthdays: 2 } }).checkin, null);
        assert.equal(normalizeSyncReminderLog({ home: { at: "2026-12-16T01:00:00.000Z", synced: -5, failed: "x" } }).home?.synced, 0);

        assert.equal(isSyncOptInNoticeDismissed(), false);
        dismissSyncOptInNotice();
        assert.equal(isSyncOptInNoticeDismissed(), true);
        assert.equal(readSyncOptInSeed(), null);
        rememberSyncOptInSeed("legacy");
        assert.equal(readSyncOptInSeed(), "legacy");
    } finally {
        delete (globalThis as any).localStorage;
    }
});

test("D6 UI 结构契约：设置页只留摘要+深链，服务桥收进开发者折叠，Hub 嵌入同步与提醒一屏卡", () => {
    const settings = fs.readFileSync(path.join(ROOT, "src/components/SettingsView.svelte"), "utf8");
    const hub = fs.readFileSync(path.join(ROOT, "src/components/dashboard/AnniversariesHubDialog.svelte"), "utf8");
    const card = fs.readFileSync(path.join(ROOT, "src/components/SyncRemindersCard.svelte"), "utf8");
    const coordinator = fs.readFileSync(path.join(ROOT, "src/panels/ui-coordinator.ts"), "utf8");

    assert.match(settings, /facade\.openSyncReminders/);
    assert.match(settings, /data-testid="reminder-sync-summary"/);
    assert.match(settings, /data-testid="bridge-sync-summary"/);
    assert.doesNotMatch(settings, /bind:checked=\{draft\.syncOccasionsToCheckin\}/);
    assert.doesNotMatch(settings, /syncOccasionsToCheckin\?\.\(\{ force: true \}\)/);
    assert.match(settings, /<details[^>]*data-testid="bridge-developer-info"[\s\S]*window\.LvContacts\?\.capabilities\.join/);
    assert.match(hub, /name="sync-reminders"/);
    assert.doesNotMatch(hub, /handleExportIcs/);
    assert.doesNotMatch(hub, /handleSyncAllToHome/);
    assert.match(card, /data-testid="sync-checkin-row"/);
    assert.match(card, /data-testid="sync-home-row"/);
    assert.match(card, /data-testid="sync-ics-row"/);
    assert.match(card, /role="switch"/);
    assert.match(card, /data-testid="sync-optin-notice"/);
    assert.match(card, /syncUpcomingAnniversariesToHome\(90\)/);
    assert.match(coordinator, /openSyncReminders\(this: any\)/);
    assert.match(coordinator, /name: "sync-reminders"/);
});

test("D6 同步卡弹窗层级：思源 3.9 双层 Dialog DOM 下把专用层类挂到内层 .b3-dialog，兼容单层 mock", () => {
    type FakeLayer = {
        classes: Set<string>;
        classList: {
            contains(name: string): boolean;
            add(name: string): void;
            remove(name: string): void;
        };
        querySelector(selector: string): FakeLayer | null;
    };
    const makeLayer = (initial: string[], inner: FakeLayer | null = null): FakeLayer => {
        const classes = new Set(initial);
        return {
            classes,
            classList: {
                contains: (name) => classes.has(name),
                add: (name) => { classes.add(name); },
                remove: (name) => { classes.delete(name); },
            },
            querySelector: (selector) => selector === ".b3-dialog" ? inner : null,
        };
    };

    // 真实思源 3.9：dialog.element 是外层 .b3-dialog--open（static wrapper），内层 .b3-dialog 才承载内联 z-index。
    const inner = makeLayer(["b3-dialog"]);
    const outer = makeLayer(["lvct-dialog-host"], inner);
    assert.equal(resolveDialogLayerElement(outer as unknown as HTMLElement), inner);
    const attached = attachDialogLayerClass(outer as unknown as HTMLElement, "lvct-sync-reminders-layer");
    assert.equal(attached, inner);
    assert.equal(inner.classes.has("lvct-sync-reminders-layer"), true);
    assert.equal(outer.classes.has("lvct-sync-reminders-layer"), false, "外层 static wrapper 不应拿层类");

    // 旧版宿主/隔离 mock：dialog.element 自身即 .b3-dialog。
    const single = makeLayer(["test-native-dialog", "b3-dialog", "b3-dialog--open"]);
    assert.equal(resolveDialogLayerElement(single as unknown as HTMLElement), single);
    assert.equal(attachDialogLayerClass(single as unknown as HTMLElement, "lvct-sync-reminders-layer"), single);
    assert.equal(single.classes.has("lvct-sync-reminders-layer"), true);

    // 未指定层类或空白时不改任何类。
    assert.equal(attachDialogLayerClass(outer as unknown as HTMLElement, undefined), null);
    assert.equal(attachDialogLayerClass(outer as unknown as HTMLElement, "   "), null);
    assert.equal(inner.classes.size, 2);
});

test("D6 同步卡弹窗层级契约：仅同步卡内层 .b3-dialog 抬到工作台宿主（--lvct-z-dialog=100）之上，焦点/Esc 逻辑不动", () => {
    const indexScss = fs.readFileSync(path.join(ROOT, "src/index.scss"), "utf8");
    const tokensScss = fs.readFileSync(path.join(ROOT, "src/style/_tokens.scss"), "utf8");
    const dialogTs = fs.readFileSync(path.join(ROOT, "src/libs/dialog.ts"), "utf8");
    const coordinator = fs.readFileSync(path.join(ROOT, "src/panels/ui-coordinator.ts"), "utf8");

    assert.match(tokensScss, /--lvct-z-dialog:\s*100;/);
    // 专用作用域规则：仅匹配同步卡层类，101 = calc(100 + 1) > 工作台宿主 100；不是全局 .b3-dialog 改写。
    assert.match(
        indexScss,
        /\.b3-dialog\.lvct-sync-reminders-layer,\s*\.b3-dialog--open\s*>\s*\.b3-dialog\.lvct-sync-reminders-layer\s*\{\s*z-index:\s*calc\(var\(--lvct-z-dialog,\s*100\)\s*\+\s*1\)\s*!important;\s*\}/,
    );
    assert.doesNotMatch(indexScss, /(^|[,}\s])\.b3-dialog\s*\{\s*z-index:/m, "不得新增全局 .b3-dialog z-index 规则");

    // openSyncReminders 仅对该卡传入专用层类；simpleDialog/svelteDialog 透传并挂到真实层级元素。
    const start = coordinator.indexOf("openSyncReminders(this: any)");
    const end = coordinator.indexOf("openWorkbenchDelegated", start);
    const syncBlock = coordinator.slice(start, end);
    assert.match(syncBlock, /layerClassName:\s*"lvct-sync-reminders-layer"/);
    assert.match(dialogTs, /attachDialogLayerClass\(dialog\.element,\s*args\.layerClassName\)/);
    assert.match(dialogTs, /layerClassName\?:\s*string/);
    assert.match(dialogTs, /dialog\.element\.classList\.add\("lvct-dialog-host"\)/);
    assert.match(dialogTs, /focusTrap = createFocusTrap\(dialog\.element,/);
    assert.match(dialogTs, /popSurface\(\)/);
});
