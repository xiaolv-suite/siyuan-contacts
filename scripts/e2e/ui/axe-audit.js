/**
 * W5-A2 隔离 axe 无障碍审计页：复用真实 Svelte 生产组件 + 生产样式，
 * 在桌面/移动与浅/深主题下扫描主工作台、联系人列表、联系人详情、设置页和捕获弹窗。
 * 由 scripts/e2e/ui-axe.mjs 通过 Chrome raw CDP 注入 axe-core 后驱动。
 */
import { mount, unmount, tick } from "svelte";
import WorkbenchHost from "./hosts/WorkbenchHost.svelte";
import CaptureDialog from "../../../src/components/capture/CaptureDialog.svelte";
import { svelteDialog } from "../../../src/libs/dialog";
import { getRoster, invalidateRoster } from "../../../src/services/roster";
import { FIELD_SPECS } from "../../../src/domain/fields";
import { DEFAULT_VIEW_PREFERENCES } from "../../../src/domain/preferences";
import { kernel } from "./siyuan-mock.js";
import zhCNMessages from "../../../public/i18n/zh-CN.json" with { type: "json" };
import "./lowfreq-chunk-dev.js";
import "../../../src/index.scss";
import "../../../src/chunks/contacts-lowfreq.scss";

const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
const mobile = params.get("mobile") === "1";
document.documentElement.setAttribute("data-theme-mode", theme);
document.getElementById("host-style")?.setAttribute("data-theme-mode", theme);
document.body.setAttribute("data-theme-mode", theme);
document.documentElement.style.colorScheme = theme;
if (theme === "dark") {
    document.documentElement.classList.add("dark");
    document.body.classList.add("body--dark");
    document.body.classList.add("theme--dark");
}

const fixture = document.querySelector("#fixture");
const settings = {
    schemaVersion: 1, notebookName: "审计笔记本", notebookId: "20260927000000-book001",
    hostDocId: "20260927000000-host001", dbBlockId: "20260927000000-block01",
    avId: "20260927000000-view001", initializedAt: "2026-09-27T00:00:00Z",
    fieldMap: Object.fromEntries(FIELD_SPECS.map((field) => [field.key, field.key])),
};
const person = {
    docId: "20260927000000-person1", itemId: "row-1", name: "审计联系人",
    phone: "13800001234", email: "audit@example.com", wechat: "audit-wx", website: "",
    birthday: "1990-05-01", isLunar: false, group: "朋友", tags: ["测试"],
    relatedItemIds: [], occupation: "产品经理",
};
const secondPerson = {
    ...person, docId: "20260927000000-person2", itemId: "row-2", name: "审计联系人二",
    phone: "13900002345",
};
const dashboard = {
    people: 2, relations: 1, birthdays: [], birthdaysThisWeek: 0,
    stale: [], staleTotal: 0, neverContacted: 0, neverContactedItemIds: [],
    followUps: [], actions: [], neverOrder: {},
    allPeople: [person, secondPerson],
};
const renderResult = () => ({
    view: {
        columns: FIELD_SPECS.map((field) => ({ id: field.key, name: field.nameZh, type: field.type })),
        rows: [person, secondPerson].map((entry) => ({
            id: entry.itemId,
            cells: [
                { valueType: "block", value: { type: "block", keyID: "name", block: { id: entry.docId, content: entry.name } } },
                { valueType: "phone", value: { type: "phone", keyID: "phone", phone: { content: entry.phone } } },
            ],
        })),
    },
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const frames = async (count = 3) => {
    for (let index = 0; index < count; index += 1) {
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    }
};
async function waitFor(predicate, message, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
        if (Date.now() > deadline) throw new Error(`${message}; fixture=${fixture.textContent?.slice(0, 300)}`);
        await pause(30);
    }
    await tick();
    await frames(2);
}

function resetKernel() {
    invalidateRoster();
    kernel.handler = async (route, body) => {
        if (route === "/api/av/renderAttributeView") return structuredClone(renderResult());
        if (route === "/api/av/getAttributeViewItemIDsByBoundIDs") {
            return Object.fromEntries((body?.blockIDs ?? []).flatMap((docId) => {
                const matches = renderResult().view.rows.filter((row) =>
                    row.cells.some((cell) => cell.value.block?.id === docId));
                return matches.length === 1 ? [[docId, matches[0].id]] : [];
            }));
        }
        if (route === "/api/sqlite/flushTransaction") return null;
        if (route === "/api/query/sql") return [];
        throw new Error(`axe 审计夹具未配置请求：${route}`);
    };
}

const facade = {
    settings,
    viewPreferences: DEFAULT_VIEW_PREFERENCES,
    i18n: zhCNMessages,
    loadDashboard: async () => structuredClone(dashboard),
    loadRecentInteractions: async () => ({}),
    loadReminderDismissals: async () => [],
    dismissReminder: async () => {},
    resumeReminder: async () => {},
    getPersonCadence: async () => null,
    savePersonCadence: async () => {},
    listContacts: async () => getRoster(settings),
    loadPersonInsights: async () => ({ timeline: [], coAttendance: [], totalEvents: 0 }),
    loadPersonNote: async () => "",
    savePersonNote: async (_docId, note) => note,
    listPersonFollowUps: async () => [],
    listTemplates: async () => [],
    listPersonAliases: async () => [],
    addPersonAlias: async () => null,
    listOrganizations: async () => [],
    listPersonOrgMemberships: async () => [],
    listCommonOrgBackground: async () => [],
    listPersonExchanges: async () => [],
    loadSelfIdentity: async () => null,
    loadPersonRelationshipLabels: async () => ({ selfDocId: "", record: null }),
    savePersonRelationshipLabels: async () => {},
    listSelfCandidates: async () => [],
};

function workbenchProps(initialView) {
    return {
        settings,
        preferences: DEFAULT_VIEW_PREFERENCES,
        initialView,
        isMobile: mobile,
        onPreferencesUpdated() {},
        onOpenPersonDoc() {},
        facade,
    };
}

async function settle() {
    await frames(4);
    await pause(180);
    await tick();
    await frames(2);
}

async function runScenario(name, setup) {
    resetKernel();
    let mounted;
    let dialog;
    try {
        ({ mounted, dialog } = await setup());
        await settle();
        const result = await window.axe.run(document.body, { resultTypes: ["violations"] });
        return {
            name,
            violations: result.violations.map((violation) => ({
                id: violation.id,
                impact: violation.impact || "unknown",
                help: violation.help,
                helpUrl: violation.helpUrl,
                nodes: violation.nodes.map((node) => ({
                    target: Array.isArray(node.target) ? node.target.join(" ") : String(node.target || ""),
                    html: String(node.html || "").slice(0, 300),
                    failureSummary: String(node.failureSummary || "").slice(0, 500),
                })),
            })),
        };
    } finally {
        try { dialog?.close?.(); } catch { /* 清理失败不掩盖审计结果 */ }
        if (mounted) {
            try { await unmount(mounted); } catch { /* 组件可能已被卸载 */ }
        }
        fixture.replaceChildren();
        fixture.style.cssText = "";
        for (const node of document.querySelectorAll(".b3-dialog, .lvct-dialog-host, .lvct-closeguard")) {
            node.remove();
        }
        await tick();
    }
}

const scenarios = [
    ["home", async () => {
        const mounted = mount(WorkbenchHost, { target: fixture, props: workbenchProps("home") });
        await waitFor(() => fixture.querySelector(".lvct-dash__actions"), "首页仪表盘未渲染");
        return { mounted };
    }],
    ["people", async () => {
        const mounted = mount(WorkbenchHost, { target: fixture, props: workbenchProps("people") });
        await waitFor(() => fixture.querySelector(".lvct-person-card"), "联系人列表未渲染");
        return { mounted };
    }],
    ["person-detail", async () => {
        const mounted = mount(WorkbenchHost, { target: fixture, props: workbenchProps("people") });
        await waitFor(() => fixture.querySelector(".lvct-person-card"), "联系人列表未渲染（详情前置）");
        fixture.querySelector(".lvct-person-card").click();
        await waitFor(() => fixture.querySelector(".lvct-dialog-panel--wide"), "联系人详情弹窗未渲染");
        return { mounted };
    }],
    ["settings", async () => {
        const mounted = mount(WorkbenchHost, { target: fixture, props: workbenchProps("settings") });
        await waitFor(() => fixture.querySelector(".lvct-settings"), "设置页未渲染");
        return { mounted };
    }],
    ["capture-dialog", async () => {
        const dialog = svelteDialog({
            title: "记录这次见面",
            component: CaptureDialog,
            props: {
                docId: settings.hostDocId,
                i18n: zhCNMessages,
                facade: {
                    settings,
                    viewPreferences: DEFAULT_VIEW_PREFERENCES,
                    previewCapture: async () => ({ docName: "审计测试笔记", linked: [person] }),
                    captureDoc: async () => ({
                        createdNames: [], createdDocIds: [], interactions: 1,
                        attendeeBlockWritten: true, occasionLinksWritten: 0, occasionLinkFailures: [],
                    }),
                },
            },
        });
        await waitFor(() => dialog.dialog.element.querySelector(".lvct-capture__steps"), "捕获弹窗未渲染");
        return { dialog };
    }],
];

try {
    const reports = [];
    for (const [name, setup] of scenarios) {
        reports.push(await runScenario(name, setup));
    }
    window.__axeReport = {
        theme,
        mobile,
        width: window.innerWidth,
        height: window.innerHeight,
        scenarios: reports,
    };
} catch (error) {
    window.__axeReport = {
        theme,
        mobile,
        width: window.innerWidth,
        height: window.innerHeight,
        fatal: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error),
        scenarios: [],
    };
}
