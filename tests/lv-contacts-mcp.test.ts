import test from "node:test";
import assert from "node:assert/strict";
import { createKernelMcpRuntime } from "../src/libs/lv-kernel-mcp.ts";
import { createLvContactsMcpDefinition } from "../src/kernel.ts";
import { createKernelReadonlyTransport } from "../src/api/kernel-readonly.ts";
import type { KernelReadonlyApiLike } from "../src/api/kernel-readonly.ts";

const NOW_MS = new Date(2026, 11, 28, 12, 0, 0).getTime();
const DAY_MS = 86400000;

function makeId(seq: number, suffix = "abcdefg"): string {
    return `${String(20261228000000 + seq).padStart(14, "0")}-${suffix}`;
}

const IDS = {
    aliceDoc: makeId(1, "aaaaaaa"),
    bobDoc: makeId(2, "bbbbbbb"),
    charlieDoc: makeId(3, "ccccccc"),
    danaDoc: makeId(4, "ddddddd"),
    erinDoc: makeId(5, "eeeeeee"),
    frankDoc: makeId(6, "fffffff"),
    graceDoc: makeId(7, "ggggggg"),
    aliceItem: makeId(8, "hhhhhhh"),
    frankItem: makeId(9, "iiiiiii"),
    org1: makeId(10, "jjjjjjj"),
    org2: makeId(11, "kkkkkkk"),
    org3: makeId(12, "lllllll"),
    org4: makeId(13, "mmmmmmm"),
    blockOpen: makeId(14, "nnnnnnn"),
    blockBlocked: makeId(15, "ooooooo"),
    blockMissing: makeId(16, "ppppppp"),
    dbBlock: makeId(17, "qqqqqqq"),
    avId: makeId(18, "rrrrrrr"),
    excerpt1: makeId(19, "sssssss"),
    excerpt2: makeId(20, "ttttttt"),
    charlieItem: makeId(21, "uuuuuuu"),
    bobItem: makeId(22, "vvvvvvv"),
    danaItem: makeId(23, "wwwwwww"),
    erinItem: makeId(24, "xxxxxxx"),
    graceItem: makeId(25, "yyyyyyy"),
};

const FIELD_MAP = {
    birthday: "k-bday",
    lunarBirthday: "k-lunar",
    phone: "k-phone",
    email: "k-email",
    wechat: "k-wechat",
    website: "k-web",
    group: "k-group",
    tags: "k-tags",
    related: "k-related",
};

function localBirthdayTimestamp(value: string): number {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day).getTime();
}

function avRow(itemId: string, docId: string, name: string, fields: {
    birthday?: string;
    isLunar?: boolean;
    phone?: string;
    email?: string;
    wechat?: string;
    website?: string;
    group?: string;
    tags?: string[];
} = {}) {
    const cells: Array<{ value: Record<string, unknown> }> = [
        { value: { keyID: "k-block", type: "block", block: { id: docId, content: name } } },
    ];
    if (fields.birthday) {
        cells.push({ value: { keyID: "k-bday", type: "date", date: { content: localBirthdayTimestamp(fields.birthday), isNotEmpty: true } } });
    }
    if (fields.isLunar !== undefined) {
        cells.push({ value: { keyID: "k-lunar", type: "checkbox", checkbox: { checked: fields.isLunar } } });
    }
    if (fields.phone) cells.push({ value: { keyID: "k-phone", type: "phone", phone: { content: fields.phone } } });
    if (fields.email) cells.push({ value: { keyID: "k-email", type: "email", email: { content: fields.email } } });
    if (fields.wechat) cells.push({ value: { keyID: "k-wechat", type: "text", text: { content: fields.wechat } } });
    if (fields.website) cells.push({ value: { keyID: "k-web", type: "url", url: { content: fields.website } } });
    if (fields.group) cells.push({ value: { keyID: "k-group", type: "select", mSelect: [{ content: fields.group }] } });
    if (fields.tags) cells.push({ value: { keyID: "k-tags", type: "mSelect", mSelect: fields.tags.map((content) => ({ content })) } });
    return { id: itemId, cells };
}

function makeFixture() {
    const openNotebook = { id: "nb-open", name: "人脉", closed: false, encrypted: false, unlocked: false, state: "open" };
    const encryptedNotebook = { id: "nb-enc", name: "加密", closed: false, encrypted: true, unlocked: false, state: "unlocked" };
    const closedNotebook = { id: "nb-closed", name: "关闭", closed: true, encrypted: false, unlocked: false, state: "closed" };
    const lockedNotebook = { id: "nb-locked", name: "锁定", closed: false, encrypted: false, unlocked: false, state: "locked" };
    const unlockedNotebook = { id: "nb-unlocked", name: "解锁态", closed: false, encrypted: true, unlocked: true, state: "unlocked" };
    const notebooks = new Map<string, any>([
        [openNotebook.id, openNotebook],
        [encryptedNotebook.id, encryptedNotebook],
        [closedNotebook.id, closedNotebook],
        [lockedNotebook.id, lockedNotebook],
        [unlockedNotebook.id, unlockedNotebook],
    ]);

    const aliceChannels = encodeURIComponent(JSON.stringify([
        { id: "c1", type: "phone", label: "手机", value: "13800138000", isPrimary: true },
        { id: "c2", type: "email", label: "邮箱", value: "alice@example.com" },
        { id: "c3", type: "wechat", label: "微信", value: "wx_alice_secret" },
        { id: "c4", type: "address", label: "地址", value: "上海市浦东新区秘密路1号" },
    ]));
    const aliceLightOrgs = encodeURIComponent(JSON.stringify([
        { id: "lw1", company: "轻量工作室", department: "产品", title: "顾问", kind: "work" },
    ]));
    const aliceIal = `custom-lvct-channels="${aliceChannels}" custom-lvct-lightweight-orgs="${aliceLightOrgs}"`;

    const live = new Map<string, { id: string; box: string; hpath: string; content: string; ial: string }>([
        [IDS.aliceDoc, { id: IDS.aliceDoc, box: "nb-open", hpath: "/人脉/爱丽丝", content: "爱丽丝", ial: aliceIal }],
        [IDS.bobDoc, { id: IDS.bobDoc, box: "nb-enc", hpath: "/加密/鲍勃", content: "鲍勃", ial: "" }],
        [IDS.charlieDoc, { id: IDS.charlieDoc, box: "nb-open", hpath: "/人脉/查理", content: "查理", ial: "" }],
        [IDS.danaDoc, { id: IDS.danaDoc, box: "nb-closed", hpath: "/关闭/戴娜", content: "戴娜", ial: "" }],
        [IDS.frankDoc, { id: IDS.frankDoc, box: "nb-open", hpath: "/人脉/弗兰克", content: "弗兰克", ial: "" }],
        [IDS.graceDoc, { id: IDS.graceDoc, box: "nb-open", hpath: "/人脉/格蕾丝", content: "格蕾丝", ial: "" }],
        [IDS.org1, { id: IDS.org1, box: "nb-open", hpath: "/人脉/组织/星河科技", content: "星河科技", ial: 'custom-lvct-org="1"' }],
        [IDS.org2, { id: IDS.org2, box: "nb-enc", hpath: "/加密/受限组织", content: "受限组织", ial: 'custom-lvct-org="1"' }],
        [IDS.org3, { id: IDS.org3, box: "nb-open", hpath: "/人脉/组织/已移除", content: "已移除组织", ial: 'custom-lvct-org="1" custom-lvct-org-removed="1"' }],
        [IDS.org4, { id: IDS.org4, box: "nb-open", hpath: "/人脉/组织/回收组织", content: "回收组织", ial: 'custom-lvct-org="1"' }],
        [IDS.blockOpen, { id: IDS.blockOpen, box: "nb-open", hpath: "/人脉/爱丽丝", content: "回访任务", ial: "" }],
        [IDS.blockBlocked, { id: IDS.blockBlocked, box: "nb-enc", hpath: "/加密/鲍勃", content: "受限任务", ial: "" }],
        [IDS.dbBlock, { id: IDS.dbBlock, box: "nb-open", hpath: "/人脉/数据库", content: "人脉库", ial: "" }],
    ]);

    const stores: Record<string, unknown> = {
        "contacts-settings.json": {
            schemaVersion: 1,
            notebookId: "nb-open",
            notebookName: "人脉",
            hostDocId: IDS.blockOpen,
            dbBlockId: IDS.dbBlock,
            avId: IDS.avId,
            fieldMap: FIELD_MAP,
            initializedAt: "2026-12-28T00:00:00.000Z",
            externalBridgeProfileEnabled: false,
        },
        "trash-bin.json": {
            schemaVersion: 1,
            entries: [
                { id: "trash-1", docId: IDS.charlieDoc, itemId: IDS.charlieItem, name: "查理", removedAt: NOW_MS - DAY_MS },
                { id: "trash-2", docId: IDS.frankDoc, itemId: IDS.frankItem, name: "弗兰克", removedAt: NOW_MS - DAY_MS },
                { id: "trash-3", docId: IDS.org4, itemId: makeId(40, "zzzzzzz"), name: "回收组织", removedAt: NOW_MS - DAY_MS },
            ],
        },
        "interaction-events.json": {
            schemaVersion: 1,
            events: [
                {
                    id: "int-1",
                    personDocId: IDS.aliceDoc,
                    occurredAt: NOW_MS - 2 * DAY_MS,
                    localDate: "2026-12-26",
                    source: "manual",
                    type: "call",
                    direction: "outbound",
                    note: "电话 13800138000 Authorization: Bearer TOPSECRET_NOTE",
                },
                {
                    id: "int-old",
                    personDocId: IDS.aliceDoc,
                    occurredAt: NOW_MS - 60 * DAY_MS,
                    localDate: "2026-10-29",
                    source: "manual",
                    type: "message",
                    note: "旧记录",
                },
                {
                    id: "int-bob",
                    personDocId: IDS.bobDoc,
                    occurredAt: NOW_MS - DAY_MS,
                    localDate: "2026-12-27",
                    source: "manual",
                    type: "call",
                },
            ],
            tombstones: [],
        },
        "follow-ups.json": {
            schemaVersion: 1,
            items: [
                {
                    id: "fu-1",
                    personDocId: IDS.aliceDoc,
                    title: "回访 13800138000",
                    dueDate: "2026-12-27",
                    status: "open",
                    createdAt: 1,
                    updatedAt: 2,
                    docBlockId: IDS.blockOpen,
                },
                {
                    id: "fu-2",
                    personDocId: IDS.aliceDoc,
                    title: "受限任务不返回",
                    dueDate: "2026-12-30",
                    status: "open",
                    createdAt: 1,
                    updatedAt: 2,
                    docBlockId: IDS.blockBlocked,
                },
                {
                    id: "fu-3",
                    personDocId: IDS.aliceDoc,
                    title: "缺失块不返回",
                    dueDate: "2026-12-29",
                    status: "open",
                    createdAt: 1,
                    updatedAt: 2,
                    docBlockId: IDS.blockMissing,
                },
                {
                    id: "fu-4",
                    personDocId: IDS.aliceDoc,
                    title: "已完成任务",
                    dueDate: "2026-12-20",
                    status: "done",
                    createdAt: 1,
                    updatedAt: 2,
                    docBlockId: IDS.blockOpen,
                },
                {
                    id: "fu-bob",
                    personDocId: IDS.bobDoc,
                    title: "加密本任务",
                    dueDate: "2026-12-29",
                    status: "open",
                    createdAt: 1,
                    updatedAt: 2,
                },
            ],
        },
        "person-promises.json": {
            schemaVersion: 1,
            promises: {
                [IDS.aliceDoc]: [
                    {
                        id: "prm-1",
                        personDocId: IDS.aliceDoc,
                        direction: "i_promised",
                        title: "引荐；Authorization: Bearer SECRET_PROMISE",
                        detail: "电话 13800138000",
                        promisedOn: "2026-12-20",
                        dueOn: "2027-01-10",
                        status: "pending",
                        createdAt: 1,
                        updatedAt: 2,
                    },
                    {
                        id: "prm-2",
                        personDocId: IDS.aliceDoc,
                        direction: "they_promised",
                        title: "已兑现",
                        promisedOn: "2026-12-01",
                        status: "fulfilled",
                        createdAt: 1,
                        updatedAt: 2,
                    },
                ],
                [IDS.bobDoc]: [
                    {
                        id: "prm-bob",
                        personDocId: IDS.bobDoc,
                        direction: "i_promised",
                        title: "加密本承诺",
                        promisedOn: "2026-12-01",
                        status: "pending",
                        createdAt: 1,
                        updatedAt: 2,
                    },
                ],
            },
        },
        "org-membership.json": {
            schemaVersion: 1,
            memberships: [
                {
                    id: "ms-1",
                    orgDocId: IDS.org1,
                    personDocId: IDS.aliceDoc,
                    department: "研发",
                    title: "架构师",
                    status: "active",
                },
                {
                    id: "ms-2",
                    orgDocId: IDS.org2,
                    personDocId: IDS.aliceDoc,
                    department: "受限部门",
                    title: "受限职务",
                    status: "active",
                },
                {
                    id: "ms-bob",
                    orgDocId: IDS.org1,
                    personDocId: IDS.bobDoc,
                    department: "加密部门",
                    title: "加密职务",
                    status: "active",
                },
            ],
        },
        "person-anniversaries.json": {
            schemaVersion: 1,
            anniversaries: {
                [IDS.aliceDoc]: [
                    {
                        id: "anniv-1",
                        personDocId: IDS.aliceDoc,
                        title: "相识纪念",
                        category: "acquaintance",
                        date: "2026-01-01",
                        isLunar: false,
                        createdAt: 1,
                        updatedAt: 2,
                    },
                    {
                        id: "anniv-muted",
                        personDocId: IDS.aliceDoc,
                        title: "免打扰纪念",
                        category: "other",
                        date: "2026-12-29",
                        isLunar: false,
                        remindDisabled: true,
                        createdAt: 1,
                        updatedAt: 2,
                    },
                ],
                [IDS.bobDoc]: [
                    {
                        id: "anniv-bob",
                        personDocId: IDS.bobDoc,
                        title: "加密本纪念",
                        category: "other",
                        date: "2026-12-29",
                        isLunar: false,
                        createdAt: 1,
                        updatedAt: 2,
                    },
                ],
            },
        },
        "person-itineraries.json": {
            schemaVersion: 1,
            itineraries: {
                [IDS.aliceDoc]: [
                    {
                        id: "itn-1",
                        personDocId: IDS.aliceDoc,
                        title: "会客拜访",
                        targetDate: "2027-01-03",
                        targetTime: "10:00",
                        status: "planned",
                        checklists: [],
                        createdAt: 1,
                        updatedAt: 2,
                    },
                    {
                        id: "itn-done",
                        personDocId: IDS.aliceDoc,
                        title: "已完成行程",
                        targetDate: "2026-12-29",
                        status: "completed",
                        checklists: [],
                        createdAt: 1,
                        updatedAt: 2,
                    },
                ],
                [IDS.bobDoc]: [
                    {
                        id: "itn-bob",
                        personDocId: IDS.bobDoc,
                        title: "加密本行程",
                        targetDate: "2026-12-29",
                        status: "planned",
                        checklists: [],
                        createdAt: 1,
                        updatedAt: 2,
                    },
                ],
            },
        },
    };

    const render = {
        columns: [
            { id: "k-block", name: "名称", type: "block" },
            { id: "k-bday", name: "生日", type: "date" },
            { id: "k-lunar", name: "农历生日", type: "checkbox" },
            { id: "k-phone", name: "电话", type: "phone" },
            { id: "k-email", name: "邮箱", type: "email" },
            { id: "k-wechat", name: "微信", type: "text" },
            { id: "k-web", name: "网站", type: "url" },
            { id: "k-group", name: "分组", type: "select" },
            { id: "k-tags", name: "标签", type: "mSelect" },
        ],
        rows: [
            avRow(IDS.aliceItem, IDS.aliceDoc, "爱丽丝", {
                birthday: "1990-01-02",
                phone: "13800138000",
                email: "alice@example.com",
                wechat: "wx_alice_secret",
                website: "https://alice.example.com",
                group: "朋友",
                tags: ["大学", "创业"],
            }),
            avRow(IDS.bobItem, IDS.bobDoc, "鲍勃", { birthday: "1991-01-05", phone: "13700137000" }),
            avRow(IDS.charlieItem, IDS.charlieDoc, "查理", { phone: "13600136000" }),
            avRow(IDS.danaItem, IDS.danaDoc, "戴娜", { phone: "13500135000" }),
            avRow(IDS.erinItem, IDS.erinDoc, "艾琳", { phone: "13400134000" }),
            avRow(IDS.frankItem, IDS.frankDoc, "弗兰克", { phone: "13300133000" }),
            avRow(IDS.graceItem, IDS.graceDoc, "格蕾丝", {
                birthday: "1992-03-03",
                email: "grace@example.com",
                group: "同事",
                tags: ["工作"],
            }),
        ],
    };

    const excerpts: Record<string, Array<{ id: string; box: string; content: string }>> = {
        [IDS.aliceDoc]: [
            { id: IDS.excerpt1, box: "nb-open", content: "爱丽丝正文开头 Authorization: Bearer SECRET_EXCERPT 13800138000 alice@example.com" },
            { id: IDS.excerpt2, box: "nb-open", content: `${"文".repeat(2200)}TAIL_SECRET` },
        ],
    };

    return {
        notebooks,
        live,
        stores,
        render,
        excerpts,
        avKeys: [
            { id: "k-block", name: "名称", type: "block" },
            { id: "k-phone", name: "电话", type: "phone" },
        ],
    };
}

function makeTransport(fixture: ReturnType<typeof makeFixture>) {
    const reads: string[] = [];
    const sqlCalls: string[] = [];
    const counts = { notebooks: 0, avKeys: 0, render: 0 };
    const transport = {
        async storageJson(path: string) {
            reads.push(path);
            const value = fixture.stores[path];
            if (value === undefined) return null;
            return JSON.parse(JSON.stringify(value));
        },
        async sqlRows(statement: string) {
            sqlCalls.push(statement);
            if (statement.includes("custom-lvct-org")) {
                return Array.from(fixture.live.values())
                    .filter((row) => row.ial.includes("custom-lvct-org="))
                    .map((row) => ({ root_id: row.id, ial: row.ial, markerCount: 1 }));
            }
            if (statement.includes("WHERE id IN")) {
                const ids = new Set(Array.from(statement.matchAll(/'((?:[^']|'')*)'/g)).map((match) => match[1].replace(/''/g, "'")));
                return Array.from(fixture.live.values()).filter((row) => ids.has(row.id)).map((row) => ({ ...row }));
            }
            const root = /root_id = '((?:[^']|'')*)'/.exec(statement);
            if (root) {
                const id = root[1].replace(/''/g, "'");
                return (fixture.excerpts[id] ?? []).map((row) => ({ ...row }));
            }
            return [];
        },
        async notebooks() {
            counts.notebooks += 1;
            return new Map(Array.from(fixture.notebooks.entries()).map(([id, nb]) => [id, { ...nb }]));
        },
        async attributeViewKeys() {
            counts.avKeys += 1;
            return fixture.avKeys.map((key) => ({ ...key }));
        },
        async renderAttributeView() {
            counts.render += 1;
            return fixture.render;
        },
    };
    return { transport, reads, sqlCalls, counts };
}

function setup(fixture = makeFixture(), nowMs = NOW_MS) {
    const instrumented = makeTransport(fixture);
    const runtime = createKernelMcpRuntime(createLvContactsMcpDefinition(instrumented.transport, { now: () => nowMs }));
    const call = async (action: string, args: Record<string, unknown> = {}) => runtime.handler({ action, ...args });
    return { fixture, ...instrumented, runtime, call };
}

function assertNoForbiddenReads(reads: string[]): void {
    assert.deepEqual(reads.filter((path) => /amap|scratchpad|localStorage/i.test(path)), []);
    assert.ok(reads.every((path) => path === "contacts-settings.json" || path.endsWith(".json")));
}

test("lv_contacts capability：四个只读 action、localRead effects、无写能力与严格 schema", async () => {
    const { runtime, call } = setup();
    assert.equal(runtime.name, "lv_contacts");
    assert.deepEqual(runtime.getActionNames().sort(), ["get_person", "search_people", "stats", "upcoming_occasions"]);
    assert.equal(runtime.config.effects.localRead, true);
    assert.equal(runtime.config.effects.localWrite, undefined);
    for (const action of runtime.getActionNames()) {
        assert.equal(runtime.config.actionEffects[action]?.localRead, true, `${action} localRead`);
        assert.equal(runtime.config.actionEffects[action]?.localWrite, undefined, `${action} 不得声明 localWrite`);
    }
    const schema = runtime.config.inputSchema as Record<string, any>;
    assert.equal(schema.additionalProperties, false);
    assert.ok(schema.properties.action.enum.includes("stats"));
    assert.ok(!runtime.getActionNames().includes("rollback_write"));
    const rejected = await call("stats", { phone: "13800138000" });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error.code, "INVALID_ARGUMENT");
    const badLimit = await call("search_people", { limit: 51 });
    assert.equal(badLimit.ok, false);
    assert.equal(badLimit.error.code, "INVALID_ARGUMENT");
});

test("stats：只统计可访问人物并过滤加密/关闭本、回收站、受限期块与仓库外引用", async () => {
    const { call, reads } = setup();
    const result = await call("stats");
    assert.equal(result.ok, true);
    assert.deepEqual(result.data, {
        initialized: true,
        notebookAccessible: true,
        personCount: 2,
        orgCount: 1,
        openFollowUpCount: 1,
        overdueFollowUpCount: 1,
        pendingPromiseCount: 1,
        upcomingBirthdayCount: 1,
        recentInteraction30d: 1,
    });
    assertNoForbiddenReads(reads);
});

test("search_people：仅返回非敏感基础字段，不检索 PII，分页/筛选稳定", async () => {
    const { call } = setup();
    const all = await call("search_people", { limit: 50 });
    assert.equal(all.ok, true);
    assert.equal(all.data.total, 2);
    assert.equal(all.data.items.length, 2);
    const alice = all.data.items.find((item: any) => item.docId === IDS.aliceDoc);
    const grace = all.data.items.find((item: any) => item.docId === IDS.graceDoc);
    assert.ok(alice && grace);
    assert.deepEqual(Object.keys(alice).sort(), ["docId", "group", "lastInteractionDate", "name", "openFollowUpCount", "orgSummary", "tags"].sort());
    assert.equal(alice.openFollowUpCount, 1);
    assert.equal(alice.lastInteractionDate, "2026-12-26");
    assert.match(alice.orgSummary, /星河科技/);
    assert.match(alice.orgSummary, /轻量工作室/);
    assert.doesNotMatch(alice.orgSummary, /受限部门|加密部门/);
    assert.equal(grace.name, "格蕾丝");
    assert.equal(grace.openFollowUpCount, 0);
    const raw = JSON.stringify(all);
    for (const secret of ["13800138000", "alice@example.com", "wx_alice_secret", "1990-01-02", "上海市浦东新区秘密路1号", "13700137000"]) {
        assert.equal(raw.includes(secret), false, `search_people 不应泄露 ${secret}`);
    }
    const byPhone = await call("search_people", { keyword: "13800138000" });
    assert.equal(byPhone.ok, true);
    assert.equal(byPhone.data.total, 0);
    const byGroup = await call("search_people", { group: "朋友" });
    assert.equal(byGroup.data.total, 1);
    assert.equal(byGroup.data.items[0].docId, IDS.aliceDoc);
    const byTag = await call("search_people", { tag: "工作" });
    assert.equal(byTag.data.total, 1);
    assert.equal(byTag.data.items[0].docId, IDS.graceDoc);
    const byOrg = await call("search_people", { query: "星河" });
    assert.equal(byOrg.data.total, 1);
    const page1 = await call("search_people", { limit: 1 });
    assert.equal(page1.data.items.length, 1);
    assert.equal(page1.data.nextCursor, "1");
    const page2 = await call("search_people", { limit: 1, cursor: page1.data.nextCursor });
    assert.equal(page2.data.items.length, 1);
    assert.equal(page2.data.nextCursor, null);
    const beyond = await call("search_people", { offset: 9 });
    assert.equal(beyond.data.items.length, 0);
    assert.equal(beyond.data.total, 2);
    const invalidCursor = await call("search_people", { cursor: "abc" });
    assert.equal(invalidCursor.ok, false);
    assert.equal(invalidCursor.error.code, "INVALID_ARGUMENT");
});

test("get_person：默认阻断 PII，备注/承诺/摘录脱敏且摘录 <=2000；includeProfile 仅在开关+显式请求时放行", async () => {
    const { call, fixture } = setup();
    const defaultResult = await call("get_person", { docId: IDS.aliceDoc });
    assert.equal(defaultResult.ok, true);
    const data = defaultResult.data;
    assert.equal(data.person.docId, IDS.aliceDoc);
    assert.equal(data.person.name, "爱丽丝");
    for (const key of ["phone", "email", "wechat", "birthday", "address", "website"]) {
        assert.equal(Object.prototype.hasOwnProperty.call(data.person, key), false, `默认 person 不得含 ${key}`);
    }
    assert.equal(data.openFollowUps.length, 1);
    assert.equal(data.openFollowUps[0].id, "fu-1");
    assert.equal(data.pendingPromises.length, 1);
    assert.equal(data.pendingPromises[0].id, "prm-1");
    assert.equal(data.recentInteractions.length, 2);
    assert.equal(data.recentInteractions[0].id, "int-1");
    assert.ok(data.excerpt.length <= 2000);
    assert.ok(data.excerpt.includes("爱丽丝正文开头"));
    const serialized = JSON.stringify(data);
    for (const secret of [
        "13800138000", "alice@example.com", "wx_alice_secret", "1990-01-02",
        "上海市浦东新区秘密路1号", "TOPSECRET_NOTE", "SECRET_PROMISE", "SECRET_EXCERPT", "TAIL_SECRET",
    ]) {
        assert.equal(serialized.includes(secret), false, `默认 get_person 不应泄露 ${secret}`);
    }

    const askProfileDisabled = await call("get_person", { docId: IDS.aliceDoc, includeProfile: true });
    assert.equal(askProfileDisabled.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(askProfileDisabled.data.person, "phone"), false);
    assert.equal(JSON.stringify(askProfileDisabled.data).includes("13800138000"), false);

    fixture.stores["contacts-settings.json"] = {
        ...(fixture.stores["contacts-settings.json"] as Record<string, unknown>),
        externalBridgeProfileEnabled: true,
    };
    const enabledNoFlag = await call("get_person", { docId: IDS.aliceDoc });
    assert.equal(Object.prototype.hasOwnProperty.call(enabledNoFlag.data.person, "phone"), false);
    const enabledProfile = await call("get_person", { docId: IDS.aliceDoc, includeProfile: true });
    assert.equal(enabledProfile.ok, true);
    assert.equal(enabledProfile.data.person.phone, "13800138000");
    assert.equal(enabledProfile.data.person.email, "alice@example.com");
    assert.equal(enabledProfile.data.person.wechat, "wx_alice_secret");
    assert.equal(enabledProfile.data.person.birthday, "1990-01-02");
    assert.equal(enabledProfile.data.person.address, "上海市浦东新区秘密路1号");
    assert.equal(enabledProfile.data.person.website, "https://alice.example.com");
    assert.equal(JSON.stringify(enabledProfile.data).includes("SECRET_EXCERPT"), false);
    assert.equal(JSON.stringify(enabledProfile.data).includes("TOPSECRET_NOTE"), false);
    assert.equal(JSON.stringify(enabledProfile.data).includes("SECRET_PROMISE"), false);
    const byItemId = await call("get_person", { id: IDS.aliceItem });
    assert.equal(byItemId.ok, true);
    assert.equal(byItemId.data.person.docId, IDS.aliceDoc);
    const missing = await call("get_person", { docId: IDS.charlieDoc });
    assert.equal(missing.ok, false);
    assert.equal(missing.error.code, "PERSON_NOT_FOUND");
    const noArg = await call("get_person");
    assert.equal(noArg.ok, false);
    assert.equal(noArg.error.code, "INVALID_ARGUMENT");
});

test("trash、加密/关闭/锁定/未解锁笔记本与缺失文档全部过滤/拒绝", async () => {
    const { call } = setup();
    for (const docId of [IDS.charlieDoc, IDS.frankDoc, IDS.bobDoc, IDS.danaDoc, IDS.erinDoc]) {
        const res = await call("get_person", { docId });
        assert.equal(res.ok, false, `${docId} 应被过滤`);
        assert.equal(res.error.code, "PERSON_NOT_FOUND");
    }
    const search = await call("search_people");
    const docs = search.data.items.map((item: any) => item.docId).sort();
    assert.deepEqual(docs, [IDS.aliceDoc, IDS.graceDoc].sort());

    for (const notebookId of ["nb-enc", "nb-closed", "nb-locked", "nb-unlocked"]) {
        const fixture = makeFixture();
        fixture.stores["contacts-settings.json"] = {
            ...(fixture.stores["contacts-settings.json"] as Record<string, unknown>),
            notebookId,
        };
        const env = setup(fixture);
        const stats = await env.call("stats");
        assert.equal(stats.ok, true);
        assert.deepEqual(stats.data, {
            initialized: true,
            notebookAccessible: false,
            personCount: 0,
            orgCount: 0,
            openFollowUpCount: 0,
            overdueFollowUpCount: 0,
            pendingPromiseCount: 0,
            upcomingBirthdayCount: 0,
            recentInteraction30d: 0,
        });
        for (const [action, args] of [
            ["search_people", {}],
            ["get_person", { docId: IDS.aliceDoc }],
            ["upcoming_occasions", {}],
        ] as const) {
            const blocked = await env.call(action, args as Record<string, unknown>);
            assert.equal(blocked.ok, false, `${notebookId} ${action} 应拒绝`);
            assert.equal(blocked.error.code, "NOTEBOOK_BLOCKED");
            const raw = JSON.stringify(blocked);
            assert.equal(raw.includes("13800138000") || raw.includes("alice@example.com") || raw.includes("爱丽丝"), false);
        }
        assert.equal(env.counts.render, 0, "受限本不应渲染数据库");
    }

    for (const mutate of [
        (fixture: ReturnType<typeof makeFixture>) => { delete fixture.stores["contacts-settings.json"]; },
        (fixture: ReturnType<typeof makeFixture>) => {
            fixture.stores["contacts-settings.json"] = {
                ...(fixture.stores["contacts-settings.json"] as Record<string, unknown>),
                notebookId: "",
            };
        },
    ]) {
        const fixture = makeFixture();
        mutate(fixture);
        const env = setup(fixture);
        const stats = await env.call("stats");
        assert.equal(stats.ok, true);
        assert.equal(stats.data.initialized, false);
        assert.equal(stats.data.notebookAccessible, false);
        assert.equal(stats.data.personCount, 0);
        for (const [action, args] of [
            ["search_people", {}],
            ["get_person", { docId: IDS.aliceDoc }],
            ["upcoming_occasions", {}],
        ] as const) {
            const result = await env.call(action, args as Record<string, unknown>);
            assert.equal(result.ok, false);
            assert.equal(result.error.code, "WORKSPACE_NOT_INITIALIZED");
        }
    }
});

test("live blocks.box 重验：移动人物/任务块到受限本立即过滤，移回可读本实时恢复", async () => {
    const { call, fixture } = setup();
    fixture.live.get(IDS.aliceDoc)!.box = "nb-enc";
    const statsBlocked = await call("stats");
    assert.equal(statsBlocked.data.personCount, 1);
    assert.equal(statsBlocked.data.openFollowUpCount, 0);
    assert.equal(statsBlocked.data.pendingPromiseCount, 0);
    assert.equal(statsBlocked.data.upcomingBirthdayCount, 0);
    assert.equal(statsBlocked.data.recentInteraction30d, 0);
    const getBlocked = await call("get_person", { docId: IDS.aliceDoc });
    assert.equal(getBlocked.ok, false);
    assert.equal(getBlocked.error.code, "PERSON_NOT_FOUND");
    fixture.live.get(IDS.aliceDoc)!.box = "nb-open";
    fixture.live.get(IDS.blockBlocked)!.box = "nb-open";
    const statsRestored = await call("stats");
    assert.equal(statsRestored.data.personCount, 2);
    assert.equal(statsRestored.data.openFollowUpCount, 2);
    assert.equal(statsRestored.data.overdueFollowUpCount, 1);
    const alice = await call("get_person", { docId: IDS.aliceDoc });
    assert.equal(alice.data.openFollowUps.length, 2);
    fixture.live.get(IDS.blockOpen)!.box = "nb-locked";
    const statsBlockTask = await call("stats");
    assert.equal(statsBlockTask.data.openFollowUpCount, 1);
    const aliceAfterBlock = await call("get_person", { docId: IDS.aliceDoc });
    assert.equal(aliceAfterBlock.data.openFollowUps.length, 1);
    assert.equal(aliceAfterBlock.data.openFollowUps[0].id, "fu-2");
    fixture.live.get(IDS.dbBlock)!.box = "nb-enc";
    const dbBlocked = await call("stats");
    assert.equal(dbBlocked.ok, false);
    assert.equal(dbBlocked.error.code, "NOTEBOOK_BLOCKED");
});

test("upcoming_occasions：纪念日/行程/生日窗口与 limit；birthday 字段仅受权限允许时返回", async () => {
    const { call, fixture } = setup();
    const res = await call("upcoming_occasions");
    assert.equal(res.ok, true);
    assert.equal(res.data.days, 30);
    assert.equal(res.data.total, 3);
    assert.deepEqual(res.data.items.map((item: any) => item.kind), ["anniversary", "birthday", "itinerary"]);
    assert.equal(res.data.items[0].date, "2027-01-01");
    assert.equal(res.data.items[0].displayDate, "1月1日");
    assert.equal(res.data.items[0].yearsCount, 1);
    assert.equal(res.data.items[1].date, "2027-01-02");
    assert.equal(Object.prototype.hasOwnProperty.call(res.data.items[1], "birthday"), false);
    assert.equal(res.data.items[2].date, "2027-01-03");
    assert.equal(res.data.items[2].targetTime, "10:00");
    const rawDefault = JSON.stringify(res.data);
    for (const secret of ["1990-01-02", "13800138000", "alice@example.com", "wx_alice_secret", "上海市浦东新区秘密路1号", "免打扰纪念", "已完成行程", "加密本纪念", "加密本行程"]) {
        assert.equal(rawDefault.includes(secret), false, `默认 upcoming 不应包含 ${secret}`);
    }
    const short = await call("upcoming_occasions", { days: 4, limit: 1 });
    assert.equal(short.data.total, 1);
    assert.equal(short.data.items.length, 1);
    assert.equal(short.data.items[0].kind, "anniversary");
    const limited = await call("upcoming_occasions", { limit: 2 });
    assert.equal(limited.data.total, 3);
    assert.equal(limited.data.items.length, 2);

    fixture.stores["contacts-settings.json"] = {
        ...(fixture.stores["contacts-settings.json"] as Record<string, unknown>),
        externalBridgeProfileEnabled: true,
    };
    const enabled = await call("upcoming_occasions");
    const birthdayItem = enabled.data.items.find((item: any) => item.kind === "birthday");
    assert.equal(birthdayItem.birthday, "1990-01-02");
    assert.equal(birthdayItem.isLunar, false);
    const rawEnabled = JSON.stringify(enabled.data);
    for (const secret of ["13800138000", "alice@example.com", "wx_alice_secret", "上海市浦东新区秘密路1号"]) {
        assert.equal(rawEnabled.includes(secret), false, `受限字段之外的 PII 不应出现：${secret}`);
    }
});

test("kernel-readonly transport：四个只读端点/存储读取/分页/错误包装", async () => {
    const calls: Array<{ route: string; body: any }> = [];
    const files: Record<string, string> = {
        "ok.json": JSON.stringify({ hello: "world" }),
        "bad.json": "{broken",
    };
    const api: KernelReadonlyApiLike = {
        storage: {
            async get(path: string) {
                if (path in files) return { text: async () => files[path] };
                throw new Error("no such file or directory");
            },
        },
        client: {
            async fetch(route: string, init) {
                const body = JSON.parse(init.body);
                calls.push({ route, body });
                let data: unknown = null;
                if (route === "/api/query/sql") {
                    if (/SELECT\s+blocked/i.test(body.stmt)) return { ok: true, status: 200, text: async () => JSON.stringify({ code: -1, msg: "denied" }) };
                    data = [{ id: "row-1", box: "nb-open" }];
                } else if (route === "/api/notebook/lsNotebooks") {
                    data = { notebooks: [{ id: "nb-open", name: "人脉", closed: false, encrypted: false, unlocked: false, state: "open" }, { id: "nb-enc", name: "加密", encrypted: true }] };
                } else if (route === "/api/av/getAttributeView") {
                    data = { av: { keyValues: [{ key: { id: "k1", name: "名称", type: "block" } }] } };
                } else if (route === "/api/av/renderAttributeView") {
                    const page = body.page;
                    if (page === 1) {
                        data = {
                            view: {
                                columns: [{ id: "k1", name: "名称", type: "block" }],
                                rows: [{ id: "item-1", cells: [{ value: { keyID: "k1", type: "block", block: { id: "doc-1", content: "甲" } } }] }],
                                rowCount: 2,
                            },
                        };
                    } else {
                        data = {
                            view: {
                                columns: [{ id: "k1", name: "名称", type: "block" }],
                                rows: [{ id: "item-2", cells: [{ value: { keyID: "k1", type: "block", block: { id: "doc-2", content: "乙" } } }] }],
                                rowCount: 2,
                            },
                        };
                    }
                }
                return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data }) };
            },
        },
    };
    const transport = createKernelReadonlyTransport(api);
    assert.deepEqual(await transport.storageJson("ok.json"), { hello: "world" });
    assert.equal(await transport.storageJson("missing.json"), null);
    await assert.rejects(() => transport.storageJson("bad.json"), /不是合法 JSON/);
    await assert.rejects(() => transport.storageJson("../escape.json"), /相对路径/);
    await assert.rejects(() => transport.sqlRows("DELETE FROM blocks"), /只允许只读 SELECT/);
    await assert.rejects(() => transport.sqlRows("SELECT 1; SELECT 2"), /只允许单条 SELECT/);
    await assert.rejects(() => transport.sqlRows("SELECT blocked"), /返回错误/);
    assert.deepEqual(await transport.sqlRows("SELECT id, box FROM blocks"), [{ id: "row-1", box: "nb-open" }]);
    const notebooks = await transport.notebooks();
    assert.equal(notebooks.get("nb-open")?.state, "open");
    assert.equal(notebooks.get("nb-enc")?.encrypted, true);
    const keys = await transport.attributeViewKeys("av-1");
    assert.deepEqual(keys, [{ id: "k1", name: "名称", type: "block" }]);
    const rendered = await transport.renderAttributeView("av-1", "block-1");
    assert.equal(rendered.rows.length, 2);
    assert.deepEqual(rendered.rows.map((row) => row.id), ["item-1", "item-2"]);
    assert.equal(calls.filter((call) => call.route === "/api/av/renderAttributeView").length, 2);
    assert.equal(calls.filter((call) => call.route === "/api/query/sql").length, 2);
    assert.ok(calls.every((call) => call.route.startsWith("/api/")));
});
