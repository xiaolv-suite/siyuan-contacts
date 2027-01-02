/**
 * 一键体验 3 位虚拟人脉（可一键清除）。
 *
 * 只创建带 `custom-lvct-demo=true` 标记的人物文档，并把创建记录保存到独立 JSON；
 * 清除时只解绑并删除仍带该标记的本记录文档，不触碰任何用户已有联系人或其原文。
 */
import type { Plugin } from "siyuan";
import { deleteBlock, getBlockAttrs, setBlockAttrs } from "../api/blocks";
import { emptyDraft, type ContactDraft, type ContactSummary } from "../domain/person";
import type { ContactsSettings } from "../domain/model";
import { loadJsonStrict, saveJsonVerified, withStoreLock } from "../data/storage";
import { createContact, removeContacts } from "./contacts";
import { addRelation, removeRelation } from "./relations";
import { removeRelationEdgeMeta } from "./relation-meta";
import { getRoster, invalidateRoster } from "./roster";

export const DEMO_PEOPLE_STATE_KEY = "demo-people.json";
export const DEMO_PEOPLE_ATTR = "custom-lvct-demo";
/** T-P1-09：30 秒体验沙盒标记；清空时只删同时带 demo/沙盒标记的文档。 */
export const SANDBOX_ATTR = "custom-lvct-sandbox";

export interface DemoPersonRecord {
    docId: string;
    itemId: string;
    name: string;
}

export interface DemoPeopleState {
    schemaVersion: 1;
    people: DemoPersonRecord[];
}

export interface DemoPersonDefinition {
    name: string;
    draft: ContactDraft;
}

export const DEMO_PEOPLE: readonly DemoPersonDefinition[] = [
    {
        name: "林知夏",
        draft: { ...emptyDraft(), name: "林知夏", phone: "13800000001", email: "zhixia.lin@example.com", wechat: "linzhixia_demo", group: "朋友", tags: ["虚拟示例"] },
    },
    {
        name: "周予安",
        draft: { ...emptyDraft(), name: "周予安", phone: "13800000002", email: "yuan.zhou@example.com", wechat: "zhouyuan_demo", birthday: "1991-06-18", group: "同事", tags: ["虚拟示例"] },
    },
    {
        name: "陈一诺",
        draft: { ...emptyDraft(), name: "陈一诺", phone: "13800000003", email: "yinuo.chen@example.com", wechat: "chenyinuo_demo", birthday: "1993-11-09", group: "朋友", tags: ["虚拟示例"] },
    },
];

/** 三位虚拟人脉的连线（两两相连，导入后关系图谱立即可见）。 */
export const DEMO_RELATION_PAIRS: ReadonlyArray<readonly [number, number]> = [[0, 1], [1, 2], [0, 2]];

export interface DemoPeopleDeps {
    createContact: typeof createContact;
    addRelation: typeof addRelation;
    setBlockAttrs: typeof setBlockAttrs;
    getBlockAttrs: typeof getBlockAttrs;
    deleteBlock: typeof deleteBlock;
    removeContacts: typeof removeContacts;
    getRoster: typeof getRoster;
    removeRelation?: typeof removeRelation;
    removeRelationEdgeMeta?: typeof removeRelationEdgeMeta;
}

const defaultDeps: DemoPeopleDeps = {
    createContact,
    addRelation,
    setBlockAttrs,
    getBlockAttrs,
    deleteBlock,
    removeContacts,
    getRoster,
    removeRelation,
    removeRelationEdgeMeta,
};

export interface DemoSeedResult {
    docIds: string[];
    firstDocId: string | null;
    created: boolean;
    people: ContactSummary[];
}

export interface DemoClearResult {
    removedRows: number;
    removedDocs: number;
    warnings: string[];
}

function normalizeState(raw: unknown): DemoPeopleState {
    if (raw === null || raw === undefined || raw === "") return { schemaVersion: 1, people: [] };
    let value: unknown = raw;
    if (typeof raw === "string") {
        try {
            value = JSON.parse(raw);
        } catch {
            throw new Error("虚拟人脉记录 JSON 损坏，已停止操作");
        }
    }
    if (!value || typeof value !== "object" || (value as { schemaVersion?: unknown }).schemaVersion !== 1) {
        throw new Error("虚拟人脉记录版本不受支持，已停止操作");
    }
    const peopleRaw = (value as { people?: unknown }).people;
    if (!Array.isArray(peopleRaw)) throw new Error("虚拟人脉记录格式无效，已停止操作");
    const people: DemoPersonRecord[] = [];
    const seen = new Set<string>();
    for (const item of peopleRaw) {
        if (!item || typeof item !== "object") throw new Error("虚拟人脉记录条目无效，已停止操作");
        const record = item as Partial<DemoPersonRecord>;
        if (typeof record.docId !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(record.docId)
            || typeof record.itemId !== "string" || !record.itemId
            || typeof record.name !== "string" || !record.name.trim()) {
            throw new Error("虚拟人脉记录条目无效，已停止操作");
        }
        if (seen.has(record.docId)) continue;
        seen.add(record.docId);
        people.push({ docId: record.docId, itemId: record.itemId, name: record.name.trim() });
    }
    return { schemaVersion: 1, people };
}

async function loadState(plugin: Plugin): Promise<DemoPeopleState> {
    return normalizeState(await loadJsonStrict(plugin, DEMO_PEOPLE_STATE_KEY));
}

async function saveState(plugin: Plugin, state: DemoPeopleState): Promise<void> {
    await saveJsonVerified(plugin, DEMO_PEOPLE_STATE_KEY, state);
}

export async function hasDemoContacts(plugin: Plugin): Promise<boolean> {
    return (await loadState(plugin)).people.length > 0;
}

export async function seedDemoContacts(
    plugin: Plugin,
    settings: ContactsSettings,
    deps: DemoPeopleDeps = defaultDeps,
): Promise<DemoSeedResult> {
    return withStoreLock(DEMO_PEOPLE_STATE_KEY, async () => {
        const state = await loadState(plugin);
        const createdByDocId = new Map<string, ContactSummary>();
        let created = false;
        for (const definition of DEMO_PEOPLE) {
            if (state.people.some((record) => record.name === definition.name)) continue;
            const summary = await deps.createContact(settings, { ...definition.draft, name: definition.name }, { allowSameName: true });
            await deps.setBlockAttrs(summary.docId, { [DEMO_PEOPLE_ATTR]: "true", [SANDBOX_ATTR]: "true" });
            state.people.push({ docId: summary.docId, itemId: summary.itemId, name: definition.name });
            createdByDocId.set(summary.docId, summary);
            created = true;
            await saveState(plugin, state);
        }
        if (state.people.length === 0) return { docIds: [], firstDocId: null, created: false, people: [] };
        const roster = await deps.getRoster(settings);
        const byDocId = new Map(roster.map((person) => [person.docId, person]));
        const ordered = state.people.map((record) => byDocId.get(record.docId) ?? createdByDocId.get(record.docId)).filter((person): person is ContactSummary => Boolean(person));
        for (const [left, right] of DEMO_RELATION_PAIRS) {
            const first = ordered.find((person) => person.docId === state.people[left]?.docId);
            const second = ordered.find((person) => person.docId === state.people[right]?.docId);
            if (first && second) await deps.addRelation(settings, first, second);
        }
        return {
            docIds: state.people.map((record) => record.docId),
            firstDocId: state.people[0]?.docId ?? null,
            created,
            people: ordered,
        };
    });
}

/** T-P1-09：30 秒可逆体验沙盒（默认关闭；进入/清空幂等且只作用于带标记的虚拟示例）。 */
export const isSandboxActive = hasDemoContacts;
export const enterSandbox = seedDemoContacts;
export const clearSandbox = clearDemoContacts;

export async function clearDemoContacts(
    plugin: Plugin,
    settings: ContactsSettings,
    deps: DemoPeopleDeps = defaultDeps,
): Promise<DemoClearResult> {
    return withStoreLock(DEMO_PEOPLE_STATE_KEY, async () => {
        const state = await loadState(plugin);
        if (state.people.length === 0) return { removedRows: 0, removedDocs: 0, warnings: [] };
        const roster = await deps.getRoster(settings);
        const byDocId = new Map(roster.map((person) => [person.docId, person]));
        const itemIds = new Set<string>();
        const marked: DemoPersonRecord[] = [];
        const remaining: DemoPersonRecord[] = [];
        const warnings: string[] = [];
        for (const record of state.people) {
            let attrs: Record<string, string>;
            try {
                attrs = await deps.getBlockAttrs(record.docId);
            } catch {
                warnings.push(`无法核对虚拟人脉标记：${record.name}`);
                remaining.push(record);
                continue;
            }
            if (attrs[DEMO_PEOPLE_ATTR] !== "true" || (attrs[SANDBOX_ATTR] !== undefined && attrs[SANDBOX_ATTR] !== "true")) {
                // 标记已丢失/被用户改动：只释放记录，不触碰文档与名册行。
                warnings.push(`已跳过非示例标记文档：${record.name}`);
                continue;
            }
            const current = byDocId.get(record.docId);
            if (current?.itemId) itemIds.add(current.itemId);
            marked.push(record);
        }
        // 先解除沙盒人物之间的关系并清掉关系边旁路元数据，保证清空后零残留。
        if (typeof deps.removeRelation === "function") {
            for (let i = 0; i < marked.length; i += 1) {
                for (let j = i + 1; j < marked.length; j += 1) {
                    const left = byDocId.get(marked[i].docId);
                    const right = byDocId.get(marked[j].docId);
                    if (!left || !right) continue;
                    if (!(left.relatedItemIds ?? []).includes(right.itemId) && !(right.relatedItemIds ?? []).includes(left.itemId)) continue;
                    try {
                        await deps.removeRelation(settings, left, right, plugin);
                    } catch {
                        warnings.push(`虚拟人脉关系清理未完成：${marked[i].name} ↔ ${marked[j].name}`);
                    }
                }
            }
        }
        if (typeof deps.removeRelationEdgeMeta === "function") {
            for (let i = 0; i < marked.length; i += 1) {
                for (let j = i + 1; j < marked.length; j += 1) {
                    try {
                        await deps.removeRelationEdgeMeta(plugin, marked[i].docId, marked[j].docId);
                    } catch {
                        warnings.push(`虚拟人脉关系边元数据清理未完成：${marked[i].name} ↔ ${marked[j].name}`);
                    }
                }
            }
        }
        if (itemIds.size > 0) await deps.removeContacts(settings, [...itemIds]);
        let removedDocs = 0;
        for (const record of marked) {
            try {
                await deps.deleteBlock(record.docId);
                removedDocs += 1;
            } catch {
                remaining.push(record);
                warnings.push(`虚拟人脉文档删除失败：${record.name}`);
            }
        }
        await saveState(plugin, { schemaVersion: 1, people: remaining });
        invalidateRoster();
        return { removedRows: itemIds.size, removedDocs, warnings };
    });
}
