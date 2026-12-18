/**
 * 受控区块待核对本地状态（P-01）：
 * - pending：未判定区块的「原文 vs 插件最新模板」快照，供批量复核面板逐条展示；
 * - notified：每篇人物文档在当前插件版本的提醒标记，实现每文档每版本只提醒一次。
 * 一律经 data/storage.ts 的写后回读与 Web Lock，不写入或覆盖用户 Markdown 正文。
 */
import type { Plugin } from "siyuan";
import { loadJson, loadJsonStrict, saveJsonVerified, withStoreLock } from "./storage.ts";

export const SECTION_REVIEW_STORAGE_KEY = "managed-section-review.json";

const OPEN_REQUEST_GLOBAL_KEY = Symbol.for("lvct.managed-section-review.open.v1");

interface OpenRequestState { requested: boolean }

function openRequestState(): OpenRequestState {
    const host = globalThis as typeof globalThis & { [key: symbol]: unknown };
    const existing = host[OPEN_REQUEST_GLOBAL_KEY] as Partial<OpenRequestState> | undefined;
    if (existing && typeof existing.requested === "boolean") return existing as OpenRequestState;
    const created: OpenRequestState = { requested: false };
    host[OPEN_REQUEST_GLOBAL_KEY] = created;
    return created;
}

export function markManagedSectionReviewOpenRequested(): void {
    openRequestState().requested = true;
}

export function consumeManagedSectionReviewOpenRequest(): boolean {
    const state = openRequestState();
    const requested = state.requested;
    state.requested = false;
    return requested;
}

export type ManagedSectionBlockReason = "user-edit" | "unverifiable";

export interface PendingManagedSection {
    key: string;
    docId: string;
    attrName: string;
    sectionLabel: string;
    reason: ManagedSectionBlockReason;
    expectedMarkdown: string;
    actualMarkdown: string;
    detectedAt: number;
    version: string;
}

export interface ManagedSectionReviewStore {
    schemaVersion: 1;
    pending: Record<string, PendingManagedSection>;
    notified: Record<string, string>;
}

function emptyStore(): ManagedSectionReviewStore {
    return { schemaVersion: 1, pending: {}, notified: {} };
}

function normalizePendingEntry(raw: unknown): PendingManagedSection | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const rec = raw as Record<string, unknown>;
    const docId = typeof rec.docId === "string" ? rec.docId : "";
    const attrName = typeof rec.attrName === "string" ? rec.attrName : "";
    if (!/^\d{14}-[0-9a-z]{7}$/.test(docId) || !/^custom-[a-z0-9-]+$/.test(attrName)) return null;
    if (rec.reason !== "user-edit" && rec.reason !== "unverifiable") return null;
    return {
        key: `${docId}::${attrName}`,
        docId,
        attrName,
        sectionLabel: typeof rec.sectionLabel === "string" ? rec.sectionLabel : attrName,
        reason: rec.reason,
        expectedMarkdown: typeof rec.expectedMarkdown === "string" ? rec.expectedMarkdown : "",
        actualMarkdown: typeof rec.actualMarkdown === "string" ? rec.actualMarkdown : "",
        detectedAt: typeof rec.detectedAt === "number" && Number.isFinite(rec.detectedAt) ? rec.detectedAt : 0,
        version: typeof rec.version === "string" ? rec.version : "",
    };
}

export function normalizeManagedSectionReviewStore(raw: unknown): ManagedSectionReviewStore {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyStore();
    const rec = raw as Record<string, unknown>;
    if (rec.schemaVersion !== 1) return emptyStore();
    const store = emptyStore();
    if (rec.pending && typeof rec.pending === "object" && !Array.isArray(rec.pending)) {
        for (const [key, value] of Object.entries(rec.pending as Record<string, unknown>)) {
            const entry = normalizePendingEntry(value);
            if (entry && entry.key === key) store.pending[key] = entry;
        }
    }
    if (rec.notified && typeof rec.notified === "object" && !Array.isArray(rec.notified)) {
        for (const [docId, version] of Object.entries(rec.notified as Record<string, unknown>)) {
            if (/^\d{14}-[0-9a-z]{7}$/.test(docId) && typeof version === "string" && version) {
                store.notified[docId] = version;
            }
        }
    }
    return store;
}

export async function loadManagedSectionReviewStore(plugin: Plugin | undefined): Promise<ManagedSectionReviewStore> {
    if (!plugin || typeof (plugin as any).loadData !== "function") return emptyStore();
    return normalizeManagedSectionReviewStore(await loadJson(plugin, SECTION_REVIEW_STORAGE_KEY));
}

export function managedSectionReviewKey(docId: string, attrName: string): string {
    return `${docId}::${attrName}`;
}

export async function upsertPendingManagedSection(plugin: Plugin | undefined, entry: PendingManagedSection): Promise<void> {
    if (!plugin || typeof (plugin as any).loadData !== "function" || typeof (plugin as any).saveData !== "function") return;
    const normalized = normalizePendingEntry(entry);
    if (!normalized) return;
    await withStoreLock(SECTION_REVIEW_STORAGE_KEY, async () => {
        const store = normalizeManagedSectionReviewStore(await loadJsonStrict(plugin, SECTION_REVIEW_STORAGE_KEY).catch(() => null));
        store.pending[normalized.key] = normalized;
        await saveJsonVerified(plugin, SECTION_REVIEW_STORAGE_KEY, store);
    });
}

export async function removePendingManagedSection(plugin: Plugin | undefined, key: string): Promise<boolean> {
    if (!plugin || typeof (plugin as any).loadData !== "function" || typeof (plugin as any).saveData !== "function") return false;
    return withStoreLock(SECTION_REVIEW_STORAGE_KEY, async () => {
        const raw = await loadJsonStrict(plugin, SECTION_REVIEW_STORAGE_KEY).catch(() => null);
        if (!raw) return false;
        const store = normalizeManagedSectionReviewStore(raw);
        if (!(key in store.pending)) return false;
        delete store.pending[key];
        await saveJsonVerified(plugin, SECTION_REVIEW_STORAGE_KEY, store);
        return true;
    });
}

/**
 * 认领「每文档每插件版本只提醒一次」标记：首次返回 true 并写入当前版本。
 * 存储读失败按异常上抛，由调用方回落内存去重，不阻断同步主流程。
 */
export async function claimManagedSectionReminder(plugin: Plugin | undefined, docId: string, version: string): Promise<boolean> {
    if (!plugin || typeof (plugin as any).loadData !== "function" || typeof (plugin as any).saveData !== "function") return true;
    return withStoreLock(SECTION_REVIEW_STORAGE_KEY, async () => {
        const raw = await loadJsonStrict(plugin, SECTION_REVIEW_STORAGE_KEY).catch(() => null);
        const store = normalizeManagedSectionReviewStore(raw);
        if (store.notified[docId] === version) return false;
        store.notified[docId] = version;
        await saveJsonVerified(plugin, SECTION_REVIEW_STORAGE_KEY, store);
        return true;
    });
}
