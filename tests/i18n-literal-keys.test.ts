/**
 * i18n 静态守门：src/components 里 text("key", ...) / tr("key", ...) 的字面量 key
 * 必须同时存在于 public/i18n/en.json 与 zh-CN.json；动态模板 key 只允许白名单前缀。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const COMPONENTS_DIR = path.join(ROOT, "src", "components");
const I18N_DIR = path.join(ROOT, "public", "i18n");

/** 动态 key 前缀白名单（非字面量模板，逐个生成后仍应能被字典覆盖）。 */
const DYNAMIC_KEY_PREFIX_WHITELIST = new Set(["offlineMapRole", "offlineMapRoleShort", "socialPrefCat_"]);

/** 2026-12-20 本轮从组件字面量扫描补齐的 125 个 key（英语不得含中文）。 */
const BACKFILLED_KEYS_20261220 = [
    "addChecklistItem",
    "bridgedCitiesLabel",
    "captureCurrentNote",
    "captureDoneFactFailures",
    "closeWorkbench",
    "common.cancel",
    "common.delete",
    "common.save",
    "common.saving",
    "confirmDeleteNoteMsg",
    "confirmDeleteNoteTitle",
    "confirmDeletePromiseMsg",
    "confirmDeletePromiseTitle",
    "coolingLoadErrorTitle",
    "copyFailed",
    "dashMobileQuickGridAria",
    "dashMoreTools",
    "dashQuickCardPreMeeting",
    "dashQuickCardRecord",
    "dashQuickCardSearch",
    "dashStatFollowups",
    "dashStatOverdueFt",
    "detailRecords",
    "detailRetryFactSave",
    "dialogDirection",
    "dialogPerson",
    "focusClearSameCity",
    "focusClearSameHometown",
    "focusSameCity",
    "focusSameHometown",
    "graphAllTags",
    "graphFilterByTag",
    "graphFilteredZeroDesc",
    "graphFilteredZeroTimelineDesc",
    "graphFilteredZeroTitle",
    "mergeConfirmMsg",
    "overdueGroupTab",
    "overdueHeatTip",
    "peopleToolsMenu",
    "preMeetingExchangesLabel",
    "preMeetingLastMetLabel",
    "retry",
    "settingsBridgeDescHuman",
    "settingsBridgeDeveloperInfo",
    "settingsBridgeProfileDescHuman",
    "settingsBridgeProfileTitleHuman",
    "settingsBridgeSyncSummary",
    "settingsBridgeWriteDescHuman",
    "settingsBridgeWriteTitleHuman",
    "settingsSyncOpenCard",
    "settingsSyncSummaryDesc",
    "syncCheckinConnected",
    "syncCheckinConnectedVersion",
    "syncCheckinDisabledTip",
    "syncCheckinDone",
    "syncCheckinFailed",
    "syncCheckinFailedDetail",
    "syncCheckinLastOk",
    "syncCheckinLastPartial",
    "syncCheckinMissing",
    "syncCheckinNoPending",
    "syncCheckinNotOk",
    "syncCheckinNow",
    "syncCheckinPending",
    "syncCheckinReadFailed",
    "syncCheckinScope",
    "syncCheckinSkipped",
    "syncCheckinSwitchAria",
    "syncCheckinTitle",
    "syncCheckinTurnedOff",
    "syncCheckinUnsupported",
    "syncExporting",
    "syncFailed",
    "syncHomeConnected",
    "syncHomeDone",
    "syncHomeEmpty",
    "syncHomeFailed",
    "syncHomeFailedDetail",
    "syncHomeLastOk",
    "syncHomeLastPartial",
    "syncHomeMissing",
    "syncHomeNow",
    "syncHomeOpen",
    "syncHomeOpenFailed",
    "syncHomePartialDone",
    "syncHomePending",
    "syncHomeReadFailed",
    "syncHomeScope",
    "syncHomeTitle",
    "syncHomeUnsupported",
    "syncIcsDone",
    "syncIcsExport",
    "syncIcsFailed",
    "syncIcsLast",
    "syncIcsLastLabel",
    "syncIcsLocal",
    "syncIcsNever",
    "syncIcsScope",
    "syncIcsTitle",
    "syncLastIncomplete",
    "syncLastLabel",
    "syncNeverSynced",
    "syncNoticeDismiss",
    "syncOptInNotice",
    "syncRemindersAria",
    "syncRemindersIntro",
    "syncRemindersLoading",
    "syncRemindersTitle",
    "syncSavePrefsFailed",
    "syncSkippedDisabled",
    "syncSkippedNotReady",
    "syncSkippedReadFailed",
    "syncSkippedUninitialized",
    "syncSkippedUnknown",
    "syncSkippedUnsupported",
    "syncSwitchOff",
    "syncSwitchOn",
    "syncSyncing",
    "tplDirectionAria",
    "tplDirectionAuto",
    "tplTypeAria",
    "tplTypeAuto",
    "tplTypeInferred",
    "tplTypeLabel",
    "unknownPerson",
];

function walk(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else out.push(full);
    }
    return out;
}

function readDict(name: string): Record<string, unknown> {
    return JSON.parse(fs.readFileSync(path.join(I18N_DIR, name), "utf8")) as Record<string, unknown>;
}

const LITERAL_CALL = /\b(?:text|tr)\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\])*)`)\s*,/g;
const TEMPLATE_CALL = /\b(?:text|tr)\(\s*`([^`]*)`\s*,/g;

function componentSourceFiles(): string[] {
    return walk(COMPONENTS_DIR).filter((file) => /\.(svelte|ts|js|mjs)$/.test(file));
}

function staticLiteralKeys(): Array<{ file: string; key: string }> {
    const found: Array<{ file: string; key: string }> = [];
    for (const file of componentSourceFiles()) {
        const source = fs.readFileSync(file, "utf8");
        const re = new RegExp(LITERAL_CALL.source, "g");
        let match: RegExpExecArray | null;
        while ((match = re.exec(source)) !== null) {
            const key = match[1] ?? match[2] ?? match[3] ?? "";
            if (!key || key.includes("${")) continue;
            found.push({ file: path.relative(ROOT, file).replace(/\\/g, "/"), key });
        }
    }
    return found;
}

test("i18n 静态：组件内 text/tr 字面量 key 均同时存在于 en.json 与 zh-CN.json", () => {
    const en = readDict("en.json");
    const zh = readDict("zh-CN.json");
    const found = staticLiteralKeys();
    assert.ok(found.length > 1000, `字面量 key 扫描数量异常：${found.length}`);
    const missingEn: string[] = [];
    const missingZh: string[] = [];
    for (const { file, key } of found) {
        if (!(key in en)) missingEn.push(`${key} (${file})`);
        if (!(key in zh)) missingZh.push(`${key} (${file})`);
    }
    assert.deepEqual([...new Set(missingEn)], [], "en.json 缺少组件引用的 key");
    assert.deepEqual([...new Set(missingZh)], [], "zh-CN.json 缺少组件引用的 key");
});

test("i18n 静态：动态模板 key 仅限白名单前缀", () => {
    const unknown: string[] = [];
    for (const file of componentSourceFiles()) {
        const source = fs.readFileSync(file, "utf8");
        const re = new RegExp(TEMPLATE_CALL.source, "g");
        let match: RegExpExecArray | null;
        while ((match = re.exec(source)) !== null) {
            const literal = match[1] ?? "";
            if (!literal.includes("${")) continue;
            const prefix = literal.slice(0, literal.indexOf("${"));
            if (!DYNAMIC_KEY_PREFIX_WHITELIST.has(prefix)) {
                unknown.push(`${prefix} — ${path.relative(ROOT, file).replace(/\\/g, "/")}`);
            }
        }
    }
    assert.deepEqual(unknown, [], "出现未列入白名单的动态模板 key 前缀");
});

test("i18n 静态：2026-12-20 补齐的 125 个 key 英文均不含中文且非空", () => {
    assert.equal(BACKFILLED_KEYS_20261220.length, 125);
    const en = readDict("en.json");
    const zh = readDict("zh-CN.json");
    for (const key of BACKFILLED_KEYS_20261220) {
        assert.equal(typeof zh[key], "string", `zh-CN.json 缺少 ${key}`);
        assert.equal(typeof en[key], "string", `en.json 缺少 ${key}`);
        assert.ok((zh[key] as string).trim().length > 0, `${key} 中文为空`);
        assert.ok((en[key] as string).trim().length > 0, `${key} 英文为空`);
        assert.ok(!/[\u4e00-\u9fff]/.test(en[key] as string), `${key} 英文含中文：${en[key]}`);
    }
});
