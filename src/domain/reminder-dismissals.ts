/**
 * 提醒暂缓（B08）：`reminder-dismissals.json` 的纯函数层。
 * 语义（docs/DATA-CONTRACT.md §3）：只屏蔽提醒呈现，不改变统计与名单口径；
 * `until` 为 YYYY-MM-DD（含当天）或空串（长期）。同一 personDocId+kind 仅一条。
 * 纯函数：无 DOM、无 IO，node --test 直接可测。
 */

export type ReminderKind = "birthday" | "stale";
export type ReminderDismissalKind = ReminderKind | "anniversary";

export interface ReminderDismissal {
    personDocId: string;
    kind: ReminderKind;
    /** YYYY-MM-DD（含当天生效）或空串（长期） */
    until: string;
}

/** 独立纪念日提醒暂缓：按纪念日 id 存储，绝不与 birthday/stale 混用 */
export interface AnniversaryReminderDismissal {
    personDocId: string;
    kind: "anniversary";
    /** YYYY-MM-DD（含当天生效）或空串（长期） */
    until: string;
    anniversaryId: string;
    anniversaryTitle?: string;
    /** 该纪念日下一次发生日期 YYYY-MM-DD（用于首页行动卡匹配） */
    anniversaryDate?: string;
}

export type AnyReminderDismissal = ReminderDismissal | AnniversaryReminderDismissal;

export interface ReminderDismissalStore {
    schemaVersion: 1;
    dismissals: AnyReminderDismissal[];
}

export const REMINDER_DISMISSALS_STORE_VERSION = 1;

import { isValidDateKey } from "./date-key.ts";
import { StoreIntegrityError } from "./store-integrity.ts";

/** 人物文档 ID（与 SQL 安全面同一校验，对齐 cadence） */
const DOC_ID_RE = /^\d{14}-[0-9a-z]{7}$/;

function isValidKind(value: unknown): value is ReminderDismissalKind {
    return value === "birthday" || value === "stale" || value === "anniversary";
}

/** 同一人物+类型+纪念日 id 唯一；生日/久未联系保持原 personDocId|kind 键 */
export function reminderDismissalKey(entry: Pick<AnyReminderDismissal, "personDocId" | "kind"> & { anniversaryId?: string }): string {
    return entry.kind === "anniversary"
        ? `${entry.personDocId}|anniversary|${entry.anniversaryId ?? ""}`
        : `${entry.personDocId}|${entry.kind}`;
}

function normalizeAnniversaryFields(candidate: Record<string, unknown>): Pick<AnniversaryReminderDismissal, "anniversaryId" | "anniversaryTitle" | "anniversaryDate"> | null {
    if (typeof candidate.anniversaryId !== "string" || !candidate.anniversaryId.trim() || candidate.anniversaryId.length > 160) return null;
    const title = typeof candidate.anniversaryTitle === "string" ? candidate.anniversaryTitle.trim().slice(0, 200) : "";
    const date = typeof candidate.anniversaryDate === "string" && isValidDateKey(candidate.anniversaryDate) ? candidate.anniversaryDate : "";
    return {
        anniversaryId: candidate.anniversaryId.trim(),
        ...(title ? { anniversaryTitle: title } : {}),
        ...(date ? { anniversaryDate: date } : {}),
    };
}

/**
 * 归一化：丢弃非法键/非法 kind/非法 until 的条目；until "0000-00-00" 类伪日期交给查询侧
 * 当天比较自然失效；同一 personDocId+kind 去重（保留最后一条）。
 */
export function normalizeDismissalStore(raw: unknown): ReminderDismissalStore {
    if (raw === null || typeof raw !== "object") return { schemaVersion: REMINDER_DISMISSALS_STORE_VERSION, dismissals: [] };
    const record = raw as Record<string, unknown>;
    if (record.schemaVersion !== REMINDER_DISMISSALS_STORE_VERSION || !Array.isArray(record.dismissals)) {
        return { schemaVersion: REMINDER_DISMISSALS_STORE_VERSION, dismissals: [] };
    }
    const byKey = new Map<string, AnyReminderDismissal>();
    for (const entry of record.dismissals) {
        if (entry === null || typeof entry !== "object") continue;
        const candidate = entry as Record<string, unknown>;
        if (typeof candidate.personDocId !== "string" || !DOC_ID_RE.test(candidate.personDocId)) continue;
        if (!isValidKind(candidate.kind)) continue;
        if (typeof candidate.until !== "string" || (candidate.until !== "" && !isValidDateKey(candidate.until))) continue;
        if (candidate.kind === "anniversary") {
            const anniversary = normalizeAnniversaryFields(candidate);
            if (!anniversary) continue;
            const normalized: AnniversaryReminderDismissal = { personDocId: candidate.personDocId, kind: "anniversary", until: candidate.until, ...anniversary };
            byKey.set(reminderDismissalKey(normalized), normalized);
            continue;
        }
        const normalized: ReminderDismissal = { personDocId: candidate.personDocId, kind: candidate.kind, until: candidate.until };
        byKey.set(reminderDismissalKey(normalized), normalized);
    }
    return { schemaVersion: REMINDER_DISMISSALS_STORE_VERSION, dismissals: [...byKey.values()] };
}

/** 严格展示/写入读取：损坏数据抛错，避免提醒故障被当成空列表。 */
export function normalizeDismissalStoreForWrite(raw: unknown): ReminderDismissalStore {
    if (raw == null || raw === "") return { schemaVersion: REMINDER_DISMISSALS_STORE_VERSION, dismissals: [] };
    if (typeof raw !== "object" || Array.isArray(raw)) {
        throw new StoreIntegrityError("提醒暂缓", "需要版本化对象");
    }
    const record = raw as Record<string, unknown>;
    if (record.schemaVersion !== REMINDER_DISMISSALS_STORE_VERSION) {
        throw new StoreIntegrityError("提醒暂缓", "版本不兼容");
    }
    if (!Array.isArray(record.dismissals)) {
        throw new StoreIntegrityError("提醒暂缓", "条目容器必须为数组");
    }
    const entries = record.dismissals as unknown[];
    const seen = new Set<string>();
    for (let index = 0; index < entries.length; index++) {
        const entry = entries[index];
        if (entry === null || typeof entry !== "object") {
            throw new StoreIntegrityError("提醒暂缓", "条目必须为对象", entries.length, index);
        }
        const candidate = entry as Record<string, unknown>;
        if (typeof candidate.personDocId !== "string" || !DOC_ID_RE.test(candidate.personDocId)
            || !isValidKind(candidate.kind) || typeof candidate.until !== "string"
            || candidate.until !== "" && !isValidDateKey(candidate.until)) {
            throw new StoreIntegrityError("提醒暂缓", "条目字段或日期无效", entries.length, index);
        }
        if (candidate.kind === "anniversary" && !normalizeAnniversaryFields(candidate)) {
            throw new StoreIntegrityError("提醒暂缓", "纪念日暂缓缺少有效纪念日标识", entries.length, index);
        }
        const key = reminderDismissalKey({
            personDocId: candidate.personDocId,
            kind: candidate.kind,
            anniversaryId: candidate.kind === "anniversary" ? String(candidate.anniversaryId).trim() : undefined,
        });
        if (seen.has(key)) {
            throw new StoreIntegrityError("提醒暂缓", `存在重复记录（${key}）`, entries.length, index);
        }
        seen.add(key);
    }
    return normalizeDismissalStore(raw);
}

/** 该人物该类提醒在 today（YYYY-MM-DD）是否处于暂缓期 */
export function isDismissed(
    dismissals: readonly AnyReminderDismissal[],
    personDocId: string,
    kind: ReminderDismissalKind,
    today: string,
    anniversaryId?: string,
): boolean {
    return dismissals.some((dismissal) =>
        dismissal.personDocId === personDocId
        && dismissal.kind === kind
        && (kind !== "anniversary" || (Boolean(anniversaryId) && dismissal.kind === "anniversary" && dismissal.anniversaryId === anniversaryId))
        && (dismissal.until === "" || dismissal.until >= today));
}

/** 纪念日独立提醒：仅按 personDocId + anniversaryId 匹配，绝不触碰 birthday/stale */
export function isAnniversaryDismissed(
    dismissals: readonly AnyReminderDismissal[],
    personDocId: string,
    anniversaryId: string,
    today: string,
): boolean {
    return dismissals.some((dismissal) =>
        dismissal.personDocId === personDocId
        && dismissal.kind === "anniversary"
        && dismissal.anniversaryId === anniversaryId
        && (dismissal.until === "" || dismissal.until >= today));
}

/** 从完整库提取某人的暂缓条目（设置页恢复列表用） */
export function dismissalsFor(
    dismissals: readonly AnyReminderDismissal[],
    personDocId: string,
): AnyReminderDismissal[] {
    return dismissals.filter((dismissal) => dismissal.personDocId === personDocId);
}
