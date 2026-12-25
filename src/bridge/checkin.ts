/**
 * 与小驴打卡（siyuan-checkin）联动的完整实现层：
 * - 运行时能力探测（区分 unsupported/pending/ready/failed 与各项能力位）
 * - 向小驴打卡幂等推送联系人生日与纪念日事项（含开关控制）
 * - 互动记录及撤销同步（deterministic externalRef + undo/rollback 能力探测 + 事件广播）
 */
import type { ContactSummary } from "../domain/person.ts";
import { toLocalDateKey } from "../domain/interactions.ts";

export type CheckinBridgeState =
    | "unsupported"
    | "pending"
    | "ready"
    | "failed";

export interface CheckinOccasionRecord {
    readonly id?: string;
    readonly title?: string;
    readonly contextBlockId?: string;
    readonly date?: string;
    readonly lunarMonth?: number;
    readonly lunarDay?: number;
}

/** 打卡 v5 `deleteEventsByExternalRef` 的稳定返回；deleted 为本次实际撤销数。 */
export interface CheckinDeleteEventsResult {
    readonly ok: boolean;
    readonly deleted: number;
    readonly eventIds?: readonly string[];
    readonly reason?: string;
}

/** 打卡插件暴露的全局桥 API（协议 v5+） */
export interface CheckinBridgeApi {
    readonly protocol?: number | string;
    readonly capabilities?: readonly string[];
    readonly version?: string | number;
    whenReady?(): Promise<boolean>;
    hasCapability?(capability: string): boolean;
    recordItem?(itemId: string, note?: string, options?: { source?: string; externalRef?: string }): Promise<{ success: boolean; recordId?: string }>;
    recordEvent?(input: { itemId: string; note?: string; source?: string; externalRef?: string }): Promise<{ id?: string } | undefined>;
    recordEventsBatch?(inputs: readonly { itemId: string; value?: number; source?: "api"; note?: string; externalRef?: string }[]): Promise<Array<{ kind?: string; eventId?: string }>>;
    getOccasions?(): CheckinOccasionRecord[];
    queryOccasions?(options?: { category?: string; includeDisabled?: boolean }): CheckinOccasionRecord[];
    addOccasionQuick?(text: string, baseDateKey?: string): Promise<{ ok: boolean; occasion?: CheckinOccasionRecord; reason?: string }>;
    syncBirthdaysFromContacts?(): Promise<{ ok: boolean; count: number; reason?: string }>;
    undoEventByExternalRef?(externalRef: string): Promise<boolean>;
    /** 打卡 v5 撤销桥（契约 B-3）：按 externalRef 撤销，可附 itemId 收窄；这是当前生态的首选接口。 */
    deleteEventsByExternalRef?(externalRef: string, options?: { itemId?: string }): Promise<CheckinDeleteEventsResult>;
    /** 旧版单数接口兼容；只允许明确返回 true 才算撤销成功。 */
    deleteEventByExternalRef?(externalRef: string): Promise<boolean>;
    rollbackEvent?(input: { itemId?: string; externalRef: string; eventId?: string }): Promise<boolean>;
    deleteEvent?(eventIdOrRef: string): Promise<boolean>;
}

declare global {
    interface Window {
        siyuanCheckin?: CheckinBridgeApi;
        xiaolvCheckin?: CheckinBridgeApi;
        lvCheckin?: CheckinBridgeApi;
        LvCheckin?: CheckinBridgeApi;
    }
}

export interface CheckinBridgeStatus {
    readonly state: CheckinBridgeState;
    /** 探测到的协议版本；仅 state=ready 时有意义 */
    readonly protocol: number | null;
    /** 打卡插件声明的能力清单；仅 state=ready 且插件提供了 capabilities 时存在 */
    readonly capabilities: readonly string[];
    /** 打卡插件版本；仅 state=ready 且插件提供了 version 时存在 */
    readonly version: string | null;
}

export interface CheckinBridgeCapabilities extends CheckinBridgeStatus {
    readonly canSyncBirthdays: boolean;
    readonly canWriteOccasions: boolean;
    readonly canReadOccasions: boolean;
    readonly canRecordEvents: boolean;
    readonly canUndoEvents: boolean;
}

function resolveCheckinBridgeApi(): CheckinBridgeApi | undefined {
    if (typeof window === "undefined") return undefined;
    const host = window as unknown as {
        siyuanCheckin?: CheckinBridgeApi;
        xiaolvCheckin?: CheckinBridgeApi;
        lvCheckin?: CheckinBridgeApi;
        LvCheckin?: CheckinBridgeApi;
    };
    const api = host.siyuanCheckin || host.xiaolvCheckin || host.lvCheckin || host.LvCheckin;
    return api && typeof api === "object" ? api : undefined;
}

function hasBridgeCapability(api: CheckinBridgeApi, cap: string): boolean {
    if (typeof api.hasCapability === "function") {
        try {
            if (api.hasCapability(cap)) return true;
        } catch {
            // ignore probe error
        }
    }
    return Array.isArray(api.capabilities) && api.capabilities.includes(cap);
}

export function detectCheckinBridge(): CheckinBridgeStatus {
    try {
        const api = resolveCheckinBridgeApi();
        if (!api) {
            return { state: "unsupported", protocol: null, capabilities: [], version: null };
        }
        const rawProtocol = api.protocol;
        const protocol = typeof rawProtocol === "number" ? rawProtocol : (rawProtocol === "siyuan-checkin" ? 5 : null);
        if (protocol === null || protocol < 5) {
            return { state: "pending", protocol, capabilities: [], version: null };
        }
        const capabilities = Array.isArray(api.capabilities) ? [...api.capabilities] : [];
        const rawVersion = api.version;
        const version = typeof rawVersion === "string" && rawVersion.trim() ? rawVersion.trim() : (typeof rawVersion === "number" ? String(rawVersion) : null);
        return {
            state: "ready",
            protocol,
            capabilities,
            version,
        };
    } catch {
        return { state: "failed", protocol: null, capabilities: [], version: null };
    }
}

export function detectCheckinBridgeCapabilities(): CheckinBridgeCapabilities {
    const base = detectCheckinBridge();
    const api = base.state === "ready" ? resolveCheckinBridgeApi() : undefined;
    if (!api) {
        return {
            ...base,
            canSyncBirthdays: false,
            canWriteOccasions: false,
            canReadOccasions: false,
            canRecordEvents: false,
            canUndoEvents: false,
        };
    }
    return {
        ...base,
        canSyncBirthdays: typeof api.syncBirthdaysFromContacts === "function",
        canWriteOccasions: hasBridgeCapability(api, "occasions.write") || typeof api.addOccasionQuick === "function",
        canReadOccasions: hasBridgeCapability(api, "occasions.read") || typeof api.queryOccasions === "function" || typeof api.getOccasions === "function",
        canRecordEvents: typeof api.recordEventsBatch === "function" || typeof api.recordEvent === "function" || typeof api.recordItem === "function",
        canUndoEvents: typeof api.deleteEventsByExternalRef === "function"
            || typeof api.undoEventByExternalRef === "function"
            || typeof api.rollbackEvent === "function"
            || typeof api.deleteEventByExternalRef === "function"
            || typeof api.deleteEvent === "function",
    };
}

/**
 * 跨插件生态联动：人脉向打卡桥安全委托记录一项习惯打卡（如“给张三打电话/发问候”）。
 * 优雅降级：打卡插件未就绪、方法缺失或调用失败时不抛出阻断异常，返回 { recorded: false, reason }。
 */
function contactCheckinExternalRef(itemId: string, personName: string, personDocId?: string): string {
    const docId = typeof personDocId === "string" ? personDocId.trim() : "";
    const cleanItemId = encodeURIComponent(String(itemId ?? "").trim());
    if (/^\d{14}-[0-9a-z]{7}$/.test(docId)) return `contacts:${docId}:checkin:${cleanItemId}`;
    // 无可信人物文档 ID 时使用稳定复合键（姓名 + 打卡项 ID），避免同名联系人互相碰撞
    const nameKey = encodeURIComponent(String(personName ?? "").trim()).slice(0, 120);
    return `contacts:contact:${nameKey}:${cleanItemId}`;
}

export async function recordCheckinForContact(
    itemId: string,
    personName: string,
    note?: string,
    personDocId?: string,
): Promise<{ recorded: boolean; reason?: string; recordId?: string }> {
    const status = detectCheckinBridge();
    if (status.state !== "ready") {
        return { recorded: false, reason: `打卡插件未就绪（${status.state}）` };
    }
    const api = resolveCheckinBridgeApi();
    if (!api) {
        return { recorded: false, reason: "打卡插件接口未找到" };
    }
    try {
        const fullNote = note?.trim() ? `[小驴人脉] ${personName} · ${note.trim()}` : `[小驴人脉] ${personName}`;
        const externalRef = contactCheckinExternalRef(itemId, personName, personDocId);
        if (typeof api.recordEvent === "function") {
            const ev = await api.recordEvent({ itemId, note: fullNote, source: "api", externalRef });
            return { recorded: Boolean(ev), recordId: ev?.id };
        }
        if (typeof api.recordEventsBatch === "function") {
            const res = await api.recordEventsBatch([{ itemId, note: fullNote, externalRef }]);
            const first = res?.[0];
            const ok = first?.kind === "recorded" || first?.kind === "duplicate";
            return { recorded: ok, recordId: first?.eventId };
        }
        if (typeof api.recordItem === "function") {
            const outcome = await api.recordItem(itemId, fullNote, { source: "lv-contacts", externalRef });
            return { recorded: Boolean(outcome?.success), recordId: outcome?.recordId };
        }
        return { recorded: false, reason: "打卡插件未提供 recordItem 能力" };
    } catch (error) {
        return { recorded: false, reason: (error as Error)?.message ?? "调用打卡接口失败" };
    }
}

function escapeBlockRefTitle(name: string): string {
    return (name || "联系人").replace(/[\r\n]+/g, " ").replace(/'/g, "’").trim() || "联系人";
}

function formatMonthDayFromDateStr(dateStr: string): { month: number; day: number } | null {
    const m = String(dateStr ?? "").trim().match(/^(?:\d{4}-)?(\d{1,2})-(\d{1,2})$/);
    if (!m) return null;
    const month = Number(m[1]);
    const day = Number(m[2]);
    if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) {
        return null;
    }
    return { month, day };
}

export interface PushOccasionsToCheckinOptions {
    enabled: boolean;
    contacts?: readonly ContactSummary[];
    anniversaries?: readonly CheckinAnniversaryInput[];
    baseDateKey?: string;
    /** 会话级幂等已推送登记集合，防止同一对象在同一会话重复推送 */
    syncedKeys?: Set<string>;
}

/** 打卡推送用的纪念日输入：兼容现代 store（date/remindOffsets）与旧测试形状（month/day/remindBeforeDays）。 */
export interface CheckinAnniversaryInput {
    id: string;
    personDocId: string;
    title: string;
    date?: string;
    month?: number;
    day?: number;
    isLunar?: boolean;
    lunarLeap?: boolean;
    remindDaysBefore?: number;
    /** 旧测试/历史形状别名（兼容） */
    remindBeforeDays?: number;
    remindOffsets?: readonly number[];
    remindDisabled?: boolean;
    enabled?: boolean;
}

export interface NormalizedCheckinAnniversary {
    id: string;
    personDocId: string;
    title: string;
    month: number;
    day: number;
    isLunar: boolean;
    lunarLeap: boolean;
    remindDays: number;
    enabled: boolean;
}

/** 把真实 AnniversaryItem / 旧形状统一成打卡所需 month/day/remindDays。 */
export function normalizeCheckinAnniversary(item: CheckinAnniversaryInput | null | undefined): NormalizedCheckinAnniversary | null {
    if (!item || typeof item !== "object") return null;
    const id = String(item.id ?? "").trim();
    const personDocId = String(item.personDocId ?? "").trim();
    const title = String(item.title ?? "").trim();
    if (!id || !personDocId || !title) return null;

    let month = typeof item.month === "number" ? item.month : 0;
    let day = typeof item.day === "number" ? item.day : 0;
    if ((!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) && item.date) {
        const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(item.date.trim());
        if (match) {
            month = Number(match[1]);
            day = Number(match[2]);
        }
    }
    if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) return null;

    const offsets = Array.isArray(item.remindOffsets)
        ? item.remindOffsets.filter((value): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 365)
        : [];
    const legacyRemindRaw = typeof item.remindDaysBefore === "number" ? item.remindDaysBefore : item.remindBeforeDays;
    const legacyRemind = typeof legacyRemindRaw === "number" && Number.isFinite(legacyRemindRaw)
        ? Math.max(0, Math.round(legacyRemindRaw))
        : 7;
    const remindDays = offsets.length > 0 ? Math.max(...offsets) : legacyRemind;
    const enabled = item.enabled !== undefined ? Boolean(item.enabled) : !item.remindDisabled;
    return {
        id,
        personDocId,
        title,
        month,
        day,
        isLunar: Boolean(item.isLunar),
        lunarLeap: Boolean(item.lunarLeap),
        remindDays,
        enabled,
    };
}

export interface PushOccasionsToCheckinResult {
    ok: boolean;
    birthdaysSynced: number;
    anniversariesPushed: number;
    /** 实际推送失败的条目/接口调用数；失败时 ok 为 false，不再把 0 条成功当成功。 */
    failed?: number;
    skipped?: string;
}

const sessionSyncedOccasionKeys = new Set<string>();

export function resetSessionSyncedOccasionKeys(): void {
    sessionSyncedOccasionKeys.clear();
}

/**
 * 向小驴打卡推送联系人生日与重要纪念日（能力探测 + 幂等 + 开关控制）
 */
export async function pushOccasionsToCheckin(
    options: PushOccasionsToCheckinOptions,
): Promise<PushOccasionsToCheckinResult> {
    if (!options.enabled) {
        return { ok: false, birthdaysSynced: 0, anniversariesPushed: 0, skipped: "disabled" };
    }
    const status = detectCheckinBridgeCapabilities();
    if (status.state !== "ready") {
        return { ok: false, birthdaysSynced: 0, anniversariesPushed: 0, skipped: status.state };
    }
    const api = resolveCheckinBridgeApi();
    if (!api) {
        return { ok: false, birthdaysSynced: 0, anniversariesPushed: 0, skipped: "unsupported" };
    }
    if (typeof api.whenReady === "function") {
        try {
            const ready = await api.whenReady();
            if (!ready) return { ok: false, birthdaysSynced: 0, anniversariesPushed: 0, skipped: "not_ready" };
        } catch {
            return { ok: false, birthdaysSynced: 0, anniversariesPushed: 0, skipped: "failed" };
        }
    }

    let birthdaysSynced = 0;
    let anniversariesPushed = 0;
    let failed = 0;
    const baseDate = options.baseDateKey || toLocalDateKey(new Date());
    const registry = options.syncedKeys ?? sessionSyncedOccasionKeys;

    // 1. 读取小驴打卡已有事项列表，用于跨重启幂等去重；读取失败终止推送，避免重复建项
    let existingOccasions: CheckinOccasionRecord[] = [];
    if (status.canReadOccasions) {
        try {
            existingOccasions = typeof api.queryOccasions === "function"
                ? api.queryOccasions({ includeDisabled: true })
                : (typeof api.getOccasions === "function" ? api.getOccasions() : []);
            if (!Array.isArray(existingOccasions)) existingOccasions = [];
        } catch {
            return { ok: false, birthdaysSynced: 0, anniversariesPushed: 0, failed: 0, skipped: "read_failed" };
        }
    }

    const hasExistingOccasion = (docId: string, titleKeyword: string): boolean =>
        existingOccasions.some((occ) => {
            const occDoc = String(occ?.contextBlockId ?? "").trim();
            const occTitle = String(occ?.title ?? "");
            return occDoc === docId && occTitle.includes(titleKeyword);
        });

    // 2. 生日同步：优先调打卡官方 syncBirthdaysFromContacts（原生支持公农历与防重），缺失时回退 addOccasionQuick
    if (typeof api.syncBirthdaysFromContacts === "function") {
        try {
            const res = await api.syncBirthdaysFromContacts();
            if (res?.ok) {
                birthdaysSynced = Number(res.count ?? 0);
            } else {
                failed += 1;
            }
        } catch (err) {
            failed += 1;
            console.warn("[LvContacts] 调用小驴打卡 syncBirthdaysFromContacts 失败:", err);
        }
    } else if (status.canWriteOccasions && typeof api.addOccasionQuick === "function" && Array.isArray(options.contacts)) {
        for (const person of options.contacts) {
            if (!person?.docId || !person?.name) continue;
            if (person.isLunar && person.birthday) {
                const md = formatMonthDayFromDateStr(person.birthday);
                if (!md) continue;
                const leapTag = person.lunarLeap ? "闰" : "";
                const key = `bday:${person.docId}:lunar:${md.month}-${md.day}:${person.lunarLeap ? "leap" : "normal"}`;
                if (registry.has(key) || hasExistingOccasion(person.docId, "生日")) continue;
                const safeName = escapeBlockRefTitle(person.name);
                const text = `每年 农历${leapTag}${md.month}月${md.day}日 ((${person.docId} '${safeName}')) ${safeName}的农历生日 提前7天提醒`;
                try {
                    const res = await api.addOccasionQuick(text, baseDate);
                    if (res?.ok) {
                        registry.add(key);
                        birthdaysSynced += 1;
                    } else {
                        failed += 1;
                    }
                } catch (err) {
                    failed += 1;
                    console.warn("[LvContacts] 推送农历生日到小驴打卡失败:", err);
                }
            } else if (person.birthday) {
                const md = formatMonthDayFromDateStr(person.birthday);
                if (!md) continue;
                const mm = String(md.month).padStart(2, "0");
                const dd = String(md.day).padStart(2, "0");
                const key = `bday:${person.docId}:solar:${mm}-${dd}`;
                if (registry.has(key) || hasExistingOccasion(person.docId, "生日")) continue;
                const safeName = escapeBlockRefTitle(person.name);
                const text = `每年 ${mm}-${dd} ((${person.docId} '${safeName}')) ${safeName}的生日 提前7天提醒`;
                try {
                    const res = await api.addOccasionQuick(text, baseDate);
                    if (res?.ok) {
                        registry.add(key);
                        birthdaysSynced += 1;
                    } else {
                        failed += 1;
                    }
                } catch (err) {
                    failed += 1;
                    console.warn("[LvContacts] 推送公历生日到小驴打卡失败:", err);
                }
            }
        }
    }

    // 3. 纪念日事项推送（需要 occasions.write / addOccasionQuick 能力）
    if (status.canWriteOccasions && typeof api.addOccasionQuick === "function" && Array.isArray(options.anniversaries) && options.anniversaries.length > 0) {
        const contactNameByDoc = new Map((options.contacts ?? []).map((p) => [p.docId, p.name]));
        for (const rawItem of options.anniversaries) {
            const item = normalizeCheckinAnniversary(rawItem);
            if (!item || !item.enabled) continue;
            const mm = String(item.month).padStart(2, "0");
            const dd = String(item.day).padStart(2, "0");
            const leapTag = item.isLunar && item.lunarLeap ? "闰" : "";
            const key = `anniv:${item.personDocId}:${item.id}:${mm}-${dd}:${item.title}${leapTag}`;
            if (registry.has(key) || hasExistingOccasion(item.personDocId, item.title)) continue;

            const personName = contactNameByDoc.get(item.personDocId) || "联系人";
            const safeName = escapeBlockRefTitle(personName);
            const datePart = item.isLunar ? `农历${leapTag}${item.month}月${item.day}日` : `${mm}-${dd}`;
            const text = `每年 ${datePart} ((${item.personDocId} '${safeName}')) ${safeName}·${item.title} 提前${item.remindDays}天提醒`;
            try {
                const res = await api.addOccasionQuick(text, baseDate);
                if (res?.ok) {
                    registry.add(key);
                    existingOccasions.push({ contextBlockId: item.personDocId, title: `${safeName}·${item.title}` });
                    anniversariesPushed += 1;
                } else {
                    failed += 1;
                }
            } catch (err) {
                failed += 1;
                console.warn("[LvContacts] 推送纪念日到小驴打卡失败:", err);
            }
        }
    }

    const hasCap = Boolean(
        typeof api.syncBirthdaysFromContacts === "function" || (status.canWriteOccasions && typeof api.addOccasionQuick === "function"),
    );
    if (!hasCap) {
        return { ok: false, birthdaysSynced, anniversariesPushed, failed, skipped: "unsupported_capability" };
    }
    return {
        ok: failed === 0,
        birthdaysSynced,
        anniversariesPushed,
        failed,
    };
}

export interface RevokeCheckinInteractionParams {
    itemId?: string;
    externalRef: string;
    eventId: string;
    personDocId: string;
}

/** 只有明确成功（true 或 `{ok:true, deleted>0}`）才算撤销成功，避免把对象/0 误判为成功。 */
function isBridgeDeleteConfirmed(result: unknown): boolean {
    if (result === true) return true;
    if (!result || typeof result !== "object") return false;
    const outcome = result as { ok?: unknown; deleted?: unknown };
    return outcome.ok === true
        && typeof outcome.deleted === "number"
        && Number.isFinite(outcome.deleted)
        && outcome.deleted > 0;
}

/**
 * 撤销互动记录时同步回滚小驴打卡：
 * - 首选打卡 v5 复数撤销桥 `deleteEventsByExternalRef(externalRef, { itemId })`，按 `{ ok, deleted }` 判真
 * - 旧版单数接口仅作兼容，且只有明确返回 true 才算成功
 * - 同时派发 `xiaolv:contacts:interaction-deleted` 生态事件作为通知；事件本身不等于打卡已确认删除
 * - 异常全隔离，不阻断人脉本地撤销
 */
export async function revokeCheckinEventForInteraction(
    params: RevokeCheckinInteractionParams,
): Promise<{ revoked: boolean; via: "bridge" | "event" | "skipped" }> {
    let revokedViaBridge = false;
    try {
        const status = detectCheckinBridge();
        const api = status.state === "ready" ? resolveCheckinBridgeApi() : undefined;
        if (api) {
            if (typeof api.deleteEventsByExternalRef === "function") {
                // v5 撤销桥：复数接口是唯一能在生产环境确认删除结果的路径。
                const itemId = typeof params.itemId === "string" && params.itemId.trim()
                    ? params.itemId.trim()
                    : undefined;
                const result = await api.deleteEventsByExternalRef(
                    params.externalRef,
                    itemId ? { itemId } : undefined,
                );
                revokedViaBridge = isBridgeDeleteConfirmed(result);
            } else if (typeof api.undoEventByExternalRef === "function") {
                revokedViaBridge = (await api.undoEventByExternalRef(params.externalRef)) === true;
            } else if (typeof api.rollbackEvent === "function") {
                revokedViaBridge = (await api.rollbackEvent({
                    itemId: params.itemId,
                    externalRef: params.externalRef,
                    eventId: params.eventId,
                })) === true;
            } else if (typeof api.deleteEventByExternalRef === "function") {
                // 单数兼容：不得用 Boolean(...)，对象或 undefined 都可能是失败。
                revokedViaBridge = (await api.deleteEventByExternalRef(params.externalRef)) === true;
            } else if (typeof api.deleteEvent === "function") {
                revokedViaBridge = (await api.deleteEvent(params.externalRef)) === true;
            }
        }
    } catch (err) {
        console.warn("[LvContacts] 撤销互动同步回滚小驴打卡失败:", err);
    }

    let dispatchedEvent = false;
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        try {
            window.dispatchEvent(new CustomEvent("xiaolv:contacts:interaction-deleted", {
                detail: {
                    source: "siyuan-contacts",
                    personDocId: params.personDocId,
                    eventId: params.eventId,
                    itemId: params.itemId,
                    externalRef: params.externalRef,
                },
            }));
            dispatchedEvent = true;
        } catch {
            // ignore
        }
    }

    // 事件只是广播通知，当前打卡插件并不消费它，不能据此声称撤销成功。
    if (revokedViaBridge) return { revoked: true, via: "bridge" };
    if (dispatchedEvent) return { revoked: false, via: "event" };
    return { revoked: false, via: "skipped" };
}
