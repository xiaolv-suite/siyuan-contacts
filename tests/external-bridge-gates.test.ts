import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
    BridgeError, BRIDGE_PROFILE_FIELDS, getBridgeCapabilities, normalizeBridgeProfileFields,
} from "../src/domain/external-bridge.ts";
import type { BridgePerson, BridgeRequestStore } from "../src/domain/external-bridge.ts";
import { createExternalBridgeApi } from "../src/services/external-bridge.ts";
import type { BridgeDependencies } from "../src/services/external-bridge.ts";
import {
    isExternalBridgeProfileEnabled, isExternalBridgeWriteEnabled, normalizeSettings,
    SETTINGS_STORAGE_KEY, type ContactsSettings,
} from "../src/domain/model.ts";
import { parseRepairSettings } from "../src/domain/settings-repair.ts";
import { saveExternalBridgeGate } from "../src/services/external-bridge-settings.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const firstId = "20261128000000-person1";
const secondId = "20261128000000-person2";
const firstRow = "20261128000000-row0001";
const secondRow = "20261128000000-row0002";
const SUMMARY_KEYS = ["docId", "group", "itemId", "name", "tags"];

const baseSettings: ContactsSettings = {
    schemaVersion: 1, notebookId: "20261128000000-notebk1", notebookName: "人脉",
    hostDocId: "20261128000000-host001", avId: "20261128000000-av00001", dbBlockId: "20261128000000-block01",
    fieldMap: {} as ContactsSettings["fieldMap"], initializedAt: "2026-11-28",
};

function fullPerson(docId = firstId, itemId = firstRow, name = "测试甲"): BridgePerson {
    return {
        docId, itemId, name, group: "朋友", tags: ["大学"],
        birthday: "1990-05-20", isLunar: true, lunarLeap: true,
        phone: "13800001234", email: "a@example.com", organization: "示例公司", role: "工程师",
    };
}

function fixture(overrides: Partial<ContactsSettings> = {}) {
    const state = {
        roster: [fullPerson(), fullPerson(secondId, secondRow, "测试乙")] as BridgePerson[],
        store: { schemaVersion: 1, requests: [] } as BridgeRequestStore,
        events: new Map<string, { date: string; note: string }>(),
        facts: [] as Array<{ id: string; text: string; category: string; date: string; sourceRef?: string }>,
        creates: 0, records: 0, saves: 0, factLoads: 0, factSaves: 0, exchanges: 0, active: true,
        anchorSettings: { ...baseSettings, ...overrides } as ContactsSettings,
    };
    let queue = Promise.resolve();
    const deps: BridgeDependencies = {
        settings: () => structuredClone(state.anchorSettings),
        guard: (original) => {
            if (!state.active) throw new BridgeError("disposed", "getPerson");
            if (original && (original.avId !== state.anchorSettings.avId
                || isExternalBridgeProfileEnabled(original) !== isExternalBridgeProfileEnabled(state.anchorSettings)
                || isExternalBridgeWriteEnabled(original) !== isExternalBridgeWriteEnabled(state.anchorSettings))) {
                throw new BridgeError("configuration_changed", "getPerson");
            }
        },
        lock: async (task) => {
            const pending = queue.then(task);
            queue = pending.then(() => {}, () => {});
            return pending;
        },
        readRequests: async () => structuredClone(state.store),
        saveRequests: async (store) => {
            state.saves += 1;
            state.store = structuredClone(store);
        },
        people: async () => structuredClone(state.roster),
        search: async (_settings, keyword) => structuredClone(state.roster).filter((person) => person.name.includes(keyword)),
        reachable: async () => true,
        newRequest: (settings, name) => ({
            checkpoint: {
                requestId: "20261128000000-reques1", notebookId: settings.notebookId, avId: settings.avId,
                dbBlockId: settings.dbBlockId, name, path: `/人脉/${name}`, draftKey: "[]", state: "new",
            },
            bindingState: "new",
        }),
        create: async (_settings, name, request) => {
            state.creates += 1;
            const created = fullPerson("20261128000000-created", "20261128000000-newrow1", name);
            state.roster.push(created);
            request.checkpoint.docId = created.docId;
            request.checkpoint.itemId = created.itemId;
            request.checkpoint.state = "verified";
            request.bindingState = "verified";
            return created;
        },
        event: async (docId, ref) => state.events.get(JSON.stringify([docId, ref])) ?? null,
        record: async (docId, ref, occurredAt, note) => {
            state.records += 1;
            const key = JSON.stringify([docId, ref]);
            const recorded = !state.events.has(key);
            state.events.set(key, { date: new Date(occurredAt).toLocaleDateString("sv-SE"), note });
            return { recorded };
        },
        recordExchange: async (input) => {
            state.exchanges += 1;
            return {
                recorded: true,
                record: {
                    id: "20261128000000-ex00001", personDocId: input.personDocId, kind: input.kind ?? "favor",
                    direction: input.direction ?? "payable", description: input.description,
                    ...(input.amount !== undefined ? { amount: input.amount } : {}), currency: input.currency ?? "CNY",
                    occurredOn: input.occurredOn ?? "2026-11-28", dueOn: input.dueOn ?? "", status: input.status ?? "open",
                    settledOn: input.settledOn ?? "", note: input.note ?? "", externalRef: input.externalRef,
                    createdAt: 1, updatedAt: 1,
                },
            };
        },
        loadFacts: async () => {
            state.factLoads += 1;
            return structuredClone(state.facts);
        },
        saveFacts: async (_docId, items) => {
            state.factSaves += 1;
            state.facts = structuredClone(items) as typeof state.facts;
        },
        pickContact: async () => fullPerson(),
    };
    return { state, deps, api: createExternalBridgeApi(deps) };
}

async function rejectsDisabled(task: () => Promise<unknown>, operation: string) {
    await assert.rejects(task, (error: BridgeError) => {
        assert.ok(error instanceof BridgeError);
        assert.equal(error.code, "bridge_disabled");
        assert.equal(error.writeState, "not_sent");
        assert.equal(error.retry, "none");
        assert.equal(error.diagnostic.operation, operation);
        assert.doesNotMatch(JSON.stringify(error), /13800001234|a@example\.com|示例公司/);
        return true;
    });
}

function assertSummaryOnly(person: BridgePerson | null, extraKeys: string[] = []) {
    assert.ok(person);
    assert.deepEqual(Object.keys(person).sort(), [...SUMMARY_KEYS, ...extraKeys].sort());
    const json = JSON.stringify(person);
    for (const secret of ["13800001234", "a@example.com", "1990-05-20", "示例公司", "工程师"]) {
        assert.equal(json.includes(secret), false, `摘要字段泄露 ${secret}`);
    }
}

test("M-02 默认门控：搜索结果、详情与选人器只返回最小五个摘要字段", async () => {
    const { api } = fixture();
    const overview = api.getOverview();
    assert.equal(overview.writable, false);
    assert.equal(overview.profileReadable, false);

    const list = await api.searchPeople("");
    assert.equal(list.length, 2);
    for (const person of list) assertSummaryOnly(person);

    assertSummaryOnly(await api.getPerson(firstId));
    assertSummaryOnly(await api.openContactPicker!({ title: "选人" }));

    await rejectsDisabled(() => api.getPersonProfile(firstId, ["phone"]), "getPersonProfile");
    await rejectsDisabled(() => api.getFacts(firstId), "getFacts");
});

test("M-02 默认门控：全部写方法返回 bridge_disabled 且零副作用", async () => {
    const { api, state } = fixture();
    await rejectsDisabled(() => api.ensurePerson("门控新人", { ref: "gate:person:1" }), "ensurePerson");
    await rejectsDisabled(() => api.ensurePerson("门控新人", { docId: firstId }), "ensurePerson");
    await rejectsDisabled(() => api.recordInteraction([firstId], { ref: "gate:event:1", date: "2026-11-28" }), "recordInteraction");
    await rejectsDisabled(() => api.appendFact(firstId, { text: "不应写入" }), "appendFact");
    await rejectsDisabled(() => api.recordExchange!({
        personDocId: firstId, description: "不应写入", externalRef: "gate:exchange:1",
    }), "recordExchange");

    assert.equal(state.creates, 0);
    assert.equal(state.records, 0);
    assert.equal(state.saves, 0);
    assert.equal(state.factLoads, 0);
    assert.equal(state.factSaves, 0);
    assert.equal(state.exchanges, 0);
    assert.equal(state.facts.length, 0);
});

test("M-02 扩展资料门控：显式开启后按白名单返回/投影，仍不自动放开写入", async () => {
    const { api, state } = fixture({ externalBridgeProfileEnabled: true });
    assert.equal(api.getOverview().profileReadable, true);
    assert.equal(api.getOverview().writable, false);

    const list = await api.searchPeople("测试甲");
    assert.equal(list.length, 1);
    assert.equal(list[0].phone, "13800001234");
    assert.equal(list[0].birthday, "1990-05-20");
    assert.equal(list[0].lunarLeap, true);
    const full = await api.getPerson(firstId);
    assert.equal(full?.email, "a@example.com");
    assert.equal(full?.organization, "示例公司");

    const selective = await api.getPersonProfile(firstId, ["phone", "birthday"]);
    assert.deepEqual(selective, { docId: firstId, phone: "13800001234", birthday: "1990-05-20" });
    assert.equal("email" in selective!, false);
    assert.equal("role" in selective!, false);
    const all = await api.getPersonProfile(firstId);
    assert.deepEqual(Object.keys(all!).sort(), ["birthday", "docId", "email", "isLunar", "lunarLeap", "organization", "phone", "role"].sort());
    assert.equal(await api.getPersonProfile("20261128000000-missing", ["phone"]), null);
    await assert.rejects(() => api.getPersonProfile(firstId, ["phone", "wechat"] as never), { code: "invalid_input" });
    await assert.rejects(() => api.getPersonProfile(firstId, "phone" as never), { code: "invalid_input" });
    await assert.rejects(() => api.getPersonProfile(firstId, ["__proto__"] as never), { code: "invalid_input" });
    assert.deepEqual(normalizeBridgeProfileFields(["phone", "phone"]), ["phone"]);
    assert.deepEqual([...BRIDGE_PROFILE_FIELDS], ["birthday", "isLunar", "lunarLeap", "phone", "email", "organization", "role"]);

    assert.deepEqual(await api.getFacts(firstId), []);
    assert.equal(state.factLoads, 1);
    await rejectsDisabled(() => api.ensurePerson("门控新人", { ref: "gate:person:1" }), "ensurePerson");
    await rejectsDisabled(() => api.recordInteraction([firstId], { ref: "gate:event:1" }), "recordInteraction");
    await rejectsDisabled(() => api.appendFact(firstId, { text: "不应写入" }), "appendFact");
    await rejectsDisabled(() => api.recordExchange!({
        personDocId: firstId, description: "不应写入", externalRef: "gate:exchange:1",
    }), "recordExchange");
    assert.equal(state.creates + state.records + state.saves + state.factSaves + state.exchanges, 0);
});

test("M-02 写入门控：开启后写方法可用但响应仍只含摘要，扩展资料读取仍关闭", async () => {
    const { api, state } = fixture({ externalBridgeWriteEnabled: true });
    assert.equal(api.getOverview().writable, true);
    assert.equal(api.getOverview().profileReadable, false);

    for (const person of await api.searchPeople("")) assertSummaryOnly(person);
    assertSummaryOnly(await api.getPerson(firstId));
    await rejectsDisabled(() => api.getPersonProfile(firstId, ["phone"]), "getPersonProfile");
    await rejectsDisabled(() => api.getFacts(firstId), "getFacts");

    const created = await api.ensurePerson("门控新人", { ref: "gate:person:1" });
    assert.equal(created.created, true);
    assertSummaryOnly(created, ["created"]);
    const selected = await api.ensurePerson("测试甲", { docId: firstId });
    assert.equal(selected.created, false);
    assertSummaryOnly(selected, ["created"]);

    const interactions = await api.recordInteraction([firstId], { ref: "gate:event:1", date: "2026-11-28" });
    assert.equal(interactions.recorded, 1);
    assert.equal(interactions.complete, true);

    const fact = await api.appendFact(firstId, { text: "已授权追加事实", category: "note" });
    assert.equal(fact.text, "已授权追加事实");
    assert.equal(state.factSaves, 1);
    await rejectsDisabled(() => api.getFacts(firstId), "getFacts");

    const exchange = await api.recordExchange!({
        personDocId: firstId, description: "已授权人情", externalRef: "gate:exchange:1",
    });
    assert.equal(exchange.recorded, true);
    assert.equal(state.creates, 1);
    assert.equal(state.records, 1);
    assert.equal(state.exchanges, 1);
});

test("M-02 兼容回归：两项均显式开启后保留既有跨插件行为（生日/扩展资料+写入）", async () => {
    const { api } = fixture({ externalBridgeProfileEnabled: true, externalBridgeWriteEnabled: true });
    assert.equal(api.getOverview().profileReadable, true);
    assert.equal(api.getOverview().writable, true);

    const homeLike = await api.searchPeople("");
    assert.equal(homeLike.length, 2);
    assert.equal(homeLike[0].birthday, "1990-05-20");
    assert.equal(homeLike[0].isLunar, true);
    assert.equal(homeLike[0].lunarLeap, true);
    const checkinLike = await api.getPerson(firstId);
    assert.equal(checkinLike?.birthday, "1990-05-20");
    assert.equal((await api.getPersonProfile(firstId, ["phone"])).phone, "13800001234");
    assert.equal((await api.recordInteraction([firstId], { ref: "compat:event:1", date: "2026-11-28" })).recorded, 1);
    assert.equal((await api.appendFact(firstId, { text: "兼容事实" })).text, "兼容事实");
    assert.equal((await api.getFacts(firstId))[0].text, "兼容事实");
    assert.equal((await api.recordExchange!({ personDocId: firstId, description: "兼容往来", externalRef: "compat:ex:1" })).recorded, true);
    assertSummaryOnly(await api.openContactPicker!());
});

test("M-02 能力账本同源：getBridgeCapabilities / capabilities / getOverview / hasCapability 一致", () => {
    const { api } = fixture();
    const expected = [
        "searchPeople", "getPerson", "getPersonProfile", "ensurePerson", "recordInteraction",
        "getUpcomingAnniversaries", "getFacts", "appendFact", "recordExchange", "openContactPicker",
        "whenReady", "getOverview", "hasCapability", "profile.read", "anniversaries.read",
        "facts.read", "facts.append", "exchanges.write", "picker.open",
        "lookupCreatorTrust", "creators.read",
    ];
    assert.deepEqual(getBridgeCapabilities(), expected);
    assert.equal(api.capabilities, getBridgeCapabilities());
    assert.equal(api.getOverview().capabilities, getBridgeCapabilities());
    assert.ok(Object.isFrozen(getBridgeCapabilities()));
    for (const capability of expected) assert.equal(api.hasCapability(capability), true, capability);
    assert.equal(api.hasCapability("executeCommand"), false);
    assert.equal(api.hasCapability("deletePerson"), false);
    assert.equal((api as unknown as Record<string, unknown>).executeCommand, undefined);
});

test("M-02 设置持久化：默认关闭、只保存 true、保留既有字段、设置修复不丢授权", async () => {
    const normalized = normalizeSettings({ ...baseSettings, externalBridgeProfileEnabled: false, externalBridgeWriteEnabled: false });
    assert.equal(isExternalBridgeProfileEnabled(normalized), false);
    assert.equal(isExternalBridgeWriteEnabled(normalized), false);
    assert.equal("externalBridgeProfileEnabled" in normalized!, false);
    assert.equal("externalBridgeWriteEnabled" in normalized!, false);

    const memory = new Map<string, unknown>();
    const plugin = {
        async loadData(key: string) { return memory.has(key) ? structuredClone(memory.get(key)) : null; },
        async saveData(key: string, value: unknown) { memory.set(key, structuredClone(value)); },
    } as never;
    memory.set(SETTINGS_STORAGE_KEY, {
        ...baseSettings, checkinItemId: "item-1", rootPath: "/03-小驴人脉", interactionWriteTarget: "profile",
    });

    const profileOn = await saveExternalBridgeGate(plugin, { profileEnabled: true });
    assert.equal(profileOn.externalBridgeProfileEnabled, true);
    assert.equal(isExternalBridgeWriteEnabled(profileOn), false);
    assert.equal(profileOn.checkinItemId, "item-1");
    assert.equal(profileOn.rootPath, "/03-小驴人脉");
    assert.equal(profileOn.interactionWriteTarget, "profile");
    assert.equal(parseRepairSettings(memory.get(SETTINGS_STORAGE_KEY)).externalBridgeProfileEnabled, true);

    const both = await saveExternalBridgeGate(plugin, { writeEnabled: true });
    assert.equal(both.externalBridgeProfileEnabled, true);
    assert.equal(both.externalBridgeWriteEnabled, true);
    assert.equal(parseRepairSettings(memory.get(SETTINGS_STORAGE_KEY)).externalBridgeWriteEnabled, true);

    const profileOff = await saveExternalBridgeGate(plugin, { profileEnabled: false });
    assert.equal(isExternalBridgeProfileEnabled(profileOff), false);
    assert.equal(isExternalBridgeWriteEnabled(profileOff), true);
    const allOff = await saveExternalBridgeGate(plugin, { writeEnabled: false });
    assert.equal(isExternalBridgeProfileEnabled(allOff), false);
    assert.equal(isExternalBridgeWriteEnabled(allOff), false);
    const persisted = memory.get(SETTINGS_STORAGE_KEY) as Record<string, unknown>;
    assert.equal("externalBridgeProfileEnabled" in persisted, false);
    assert.equal("externalBridgeWriteEnabled" in persisted, false);

    const missing = { async loadData() { return null; }, async saveData() {} } as never;
    await assert.rejects(() => saveExternalBridgeGate(missing, { profileEnabled: true }), /设置缺失/);
});

test("M-02 文档与设置界面契约：能力账本、门控说明与 UI 开关同源", () => {
    const bridgeDoc = read("docs/BRIDGE.md");
    for (const capability of getBridgeCapabilities()) {
        assert.ok(bridgeDoc.includes(capability), `BRIDGE.md 缺少能力 ${capability}`);
    }
    for (const token of ["bridge_disabled", "getPersonProfile", "externalBridgeProfileEnabled", "externalBridgeWriteEnabled", "executeCommand"]) {
        assert.ok(bridgeDoc.includes(token), `BRIDGE.md 缺少门控说明 ${token}`);
    }
    const contract = read("docs/DATA-CONTRACT.md");
    for (const token of ["externalBridgeProfileEnabled", "externalBridgeWriteEnabled", "bridge_disabled", "getPersonProfile"]) {
        assert.ok(contract.includes(token), `DATA-CONTRACT.md 缺少门控说明 ${token}`);
    }
    const settingsView = read("src/components/SettingsView.svelte");
    assert.match(settingsView, /facade\.setExternalBridgeGate/);
    assert.match(settingsView, /data-testid="bridge-profile-gate"/);
    assert.match(settingsView, /data-testid="bridge-write-gate"/);
    assert.match(settingsView, /window\.LvContacts\?\.capabilities\.join/);
    const facade = read("src/services/contact-facade-methods.ts");
    assert.match(facade, /async setExternalBridgeGate\(this: any, patch: ExternalBridgeGatePatch\)/);
    const bridgeEntry = read("src/bridge/external-bridge.ts");
    assert.match(bridgeEntry, /isExternalBridgeProfileEnabled\(original\) !== isExternalBridgeProfileEnabled\(current\)/);
    assert.match(bridgeEntry, /isExternalBridgeWriteEnabled\(original\) !== isExternalBridgeWriteEnabled\(current\)/);
});
