/**
 * T-P1-08 / T-P207-02 自媒体博主信任清单服务层。
 * 一人一思源文档纯 Markdown 留存（/信任博主/<博主名>）；独立 JSON 索引；硬隔离现实人脉。
 * 读只走 creator-trust.json；写经 Web Lock 临界区 + 写后回读验证。
 */
import type { Plugin } from "siyuan";
import type { ContactsSettings } from "../domain/model.ts";
import { createDocWithMd } from "../api/client.ts";
import { flushBlockIndex, setBlockAttrs, updateBlockMd } from "../api/blocks.ts";
import {
    CREATOR_TRUST_KEY,
    loadCreatorTrustStore,
    loadCreatorTrustStoreStrict,
    saveCreatorTrustStore,
    withStoreLock,
} from "../data/creator-trust.ts";
import {
    creatorAccountConflict,
    creatorDocumentHPath,
    creatorIsDueForVerification,
    lookupCreatorTrust,
    normalizeCreatorTrustRecord,
    renderCreatorTrustMarkdown,
    type CreatorTrustLookupQuery,
    type CreatorTrustRecord,
    type CreatorTrustStore,
} from "../domain/creator-trust.ts";

export const CREATOR_TRUST_ATTR = "custom-lvct-entity-kind";
export const CREATOR_TRUST_ID_ATTR = "custom-lvct-creator-id";

export interface CreatorTrustInput {
    id?: string;
    name: string;
    accounts?: unknown;
    domains?: string[];
    trustLevel?: string;
    positioning?: string;
    verificationTrail?: unknown[];
    sponsorshipNotes?: string;
    representativeWorks?: unknown[];
    lastVerifiedDate?: string;
    verificationReminderEnabled?: boolean;
    docId?: string;
    hpath?: string;
}

export interface CreatorTrustSnapshot {
    records: CreatorTrustRecord[];
    dueIds: string[];
    dueCount: number;
}

export interface CreatorTrustMutationResult {
    record: CreatorTrustRecord;
    created: boolean;
}

function makeId(now: number): string {
    return `creator-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function loadCreatorTrustSnapshot(plugin: Plugin, now: Date = new Date()): Promise<CreatorTrustSnapshot> {
    const store = await loadCreatorTrustStore(plugin);
    const records = store.records.slice().sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
    const dueIds = records.filter((record) => creatorIsDueForVerification(record, now)).map((record) => record.id);
    return { records, dueIds, dueCount: dueIds.length };
}

/** 只读查询：按平台 / 账号或主页链接 / 名称精确匹配（不写盘、不建文档）。 */
export async function queryCreatorTrust(plugin: Plugin, query: CreatorTrustLookupQuery | unknown): Promise<CreatorTrustRecord | null> {
    return lookupCreatorTrust(await loadCreatorTrustStore(plugin), query);
}

export async function saveCreatorTrustRecord(
    plugin: Plugin,
    settings: ContactsSettings,
    input: CreatorTrustInput,
): Promise<CreatorTrustMutationResult> {
    if (!settings.notebookId) throw new Error("人脉笔记本尚未就绪，无法保存信任博主文档");
    const name = String(input?.name ?? "").trim();
    if (!name) throw new Error("博主名称为必填项");
    if (/[\u0000-\u001f\u007f]/.test(name)) throw new Error("博主名称不能包含换行或控制字符");

    return withStoreLock(CREATOR_TRUST_KEY, async () => {
        const store: CreatorTrustStore = await loadCreatorTrustStoreStrict(plugin);
        const existing = input.id ? store.records.find((record) => record.id === input.id) : undefined;
        if (input.id && !existing) throw new Error("要更新的信任博主记录不存在");
        const now = Date.now();
        const normalized = normalizeCreatorTrustRecord({
            ...(existing ?? {}),
            ...input,
            id: existing?.id ?? (input.id || makeId(now)),
            docId: existing?.docId ?? input.docId ?? "",
            hpath: existing?.hpath ?? input.hpath ?? "",
            createdAt: existing?.createdAt || now,
            updatedAt: now,
        }, store.records.length);
        if (!normalized) throw new Error("博主名称为必填项");
        const conflict = creatorAccountConflict(store, normalized);
        if (conflict) {
            throw new Error(`主页链接或账号已归属信任博主「${conflict.record.name}」，未重复建档`);
        }
        const hpath = existing?.hpath || normalized.hpath || creatorDocumentHPath(settings, normalized.name);
        const markdown = renderCreatorTrustMarkdown(normalized);
        let docId = existing?.docId || normalized.docId;
        let created = false;
        if (docId) {
            await updateBlockMd(docId, markdown);
        } else {
            docId = await createDocWithMd(settings.notebookId, hpath, markdown);
            if (!docId) throw new Error("信任博主文档创建失败");
            created = true;
        }
        try {
            await setBlockAttrs(docId, {
                [CREATOR_TRUST_ATTR]: "creator",
                [CREATOR_TRUST_ID_ATTR]: normalized.id,
            });
            await flushBlockIndex();
        } catch (error) {
            console.warn("[LvContacts] 设置信任博主文档属性失败（已降级保留正文）：", error);
        }
        const saved: CreatorTrustRecord = { ...normalized, docId, hpath };
        const records = store.records.slice();
        const index = records.findIndex((record) => record.id === saved.id);
        if (index >= 0) records[index] = saved;
        else records.push(saved);
        await saveCreatorTrustStore(plugin, { schemaVersion: 1, records });
        return { record: saved, created };
    });
}

export async function deleteCreatorTrustRecord(plugin: Plugin, id: string): Promise<boolean> {
    const target = String(id ?? "").trim();
    if (!target) return false;
    return withStoreLock(CREATOR_TRUST_KEY, async () => {
        const store = await loadCreatorTrustStoreStrict(plugin);
        if (!store.records.some((record) => record.id === target)) return false;
        await saveCreatorTrustStore(plugin, {
            schemaVersion: 1,
            records: store.records.filter((record) => record.id !== target),
        });
        return true;
    });
}
