/**
 * 思源日记（Daily Note）双向链接同步服务。
 * 当用户记录一笔互动（见面/电话/聚餐等）时，安全追加到指定日期的日记文档末尾，
 * 并以 siyuan://blocks/<personDocId> 双向锚定人物，使得日记与人脉图谱彻底咬合。
 */
import {
    appendBlockMd,
    deleteBlock,
    diaryZoneKernelPost,
    findDailyNoteDocument,
    flushBlockIndex,
    getBlockAttrs,
    insertBlockAfterMd,
    setBlockAttrs,
    updateBlockMd,
} from "../api/blocks";
import { createDailyNote, KernelPermissionError, KernelResponseError, listNotebooks, querySql } from "../api/client";
import { buildDailyNoteInteractionMarkdown, buildDailyNoteOccasionMarkdown, buildDailyNoteFollowUpTaskMarkdown, type DiaryFollowUpTaskInput } from "../domain/diary-sync.ts";
import type { InteractionDirection, InteractionType } from "../domain/interactions.ts";
import { toLocalDateKey } from "../domain/interactions.ts";
import {
    buildXiaolvLifeLogAttrs,
    ensureXiaolvDiaryZone,
    findOrCreateTodayDailyNoteDocId,
    findTodayDailyNoteProbe,
    resolveDailyNotebookId,
    withDailyNoteLock,
} from "../libs/lv-notice-kit";
import { assertBlocksWritable, assertNotebookWritable } from "./encrypted-notebook";
import { isEncryptedNotebookError } from "../libs/lv-encrypted-notebook.ts";

const ECOSYSTEM_EXACT_NAMES = new Set([
    "管家", "人脉", "题库", "闪卡", "拾遗", "打卡", "常用", "雷切",
    "小驴", "小驴管家", "小驴人脉", "小驴题库", "小驴闪卡", "小驴拾遗", "小驴打卡", "小驴常用", "小驴雷切", "小驴生态", "小驴空间", "小驴笔记本",
    "siyuan-home", "siyuan-contacts", "siyuan-glean", "siyuan-exam", "siyuan-checkin", "siyuan-cards", "siyuan-lv-cards", "siyuan-speed-switch",
    "xiaolv-common", "lv-cards", "lvcommon", "lv-common", "speed-switch", "xiaolv",
]);
const ECOSYSTEM_BRAND_EXACT_RE = /^小驴(?:管家|人脉|题库|闪卡|拾遗|打卡|常用|雷切|生态|空间|笔记本)(?:专属本|专用本|笔记本|空间)?$/;
const ECOSYSTEM_ID_TOKEN_RE = /(?:^|[\s._/-])(?:xiaolv|lv-cards|lvcommon|lv-common|speed-switch|siyuan-home|siyuan-contacts|siyuan-glean|siyuan-exam|siyuan-checkin|siyuan-cards|siyuan-lv-cards|siyuan-speed-switch)(?:$|[\s._/-])/i;

export function isEcosystemNotebookName(name?: string): boolean {
    const raw = String(name || "").trim();
    if (!raw) return false;
    const stripped = raw
        .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s·•\-_:：]+|[\p{Extended_Pictographic}\uFE0F\u200D\s·•\-_:：]+$/gu, "")
        .trim();
    if (!stripped) return false;
    const lower = stripped.toLowerCase();
    if (ECOSYSTEM_EXACT_NAMES.has(lower)) return true;
    if (ECOSYSTEM_BRAND_EXACT_RE.test(stripped)) return true;
    if (ECOSYSTEM_ID_TOKEN_RE.test(stripped)) return true;
    return false;
}

/**
 * 解析并校验合法的非生态日记本 ID：
 * 彻底委托共享 lv-kit resolveDailyNotebookId，严禁回落人脉专属本（settings.notebookId）或任意 openNb[0]；
 * 若未命中或命中已关闭/生态专属笔记本，严格 fail-closed 返回空串。
 */
async function resolveSafeDailyNotebookId(_contactsNotebookId?: string): Promise<string> {
    let resolved = "";
    try {
        resolved = (await resolveDailyNotebookId(diaryZoneKernelPost))?.trim() || "";
    } catch {
        return "";
    }
    if (!resolved) return "";
    try {
        const notebooks = await listNotebooks();
        const matched = notebooks.find((nb) => nb.id?.trim() === resolved);
        if (!matched || matched.closed || isEcosystemNotebookName(matched.name)) {
            return "";
        }
        return matched.id.trim();
    } catch {
        return "";
    }
}

export class DailyNoteCreateUnknownError extends Error {
    constructor(readonly notebookId: string, readonly date: string, options?: ErrorOptions) {
        super(`日记创建结果未知（${date}）；已停止写入，请先检查目标笔记本后再重试`, options);
        this.name = "DailyNoteCreateUnknownError";
    }
}

export type DailyNoteAppendFailureReason = "create-failed" | "write-failed";

/** 日记块锚点属性写入失败时的显式错误态（不阻断正文写入，但不再静默丢失导航锚点）。 */
export interface DailyNoteAnchorWarning {
    blockId: string;
    attributes: string[];
    error: string;
}

async function applyDiaryBlockAnchors(
    blockId: string,
    attrs: Record<string, string>,
    scene: string,
): Promise<DailyNoteAnchorWarning | undefined> {
    try {
        await setBlockAttrs(blockId, attrs);
        return undefined;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const warning: DailyNoteAnchorWarning = { blockId, attributes: Object.keys(attrs), error: message };
        console.warn(`[LvContacts] 日记块锚点写入失败（${scene}，blockId=${blockId}）：`, error, warning);
        return warning;
    }
}

/** 日记追加的可解释失败：区分「创建日记文档失败」与「写入/回读失败」，供 UI 明确提示。 */
export class DailyNoteAppendError extends Error {
    constructor(readonly reason: DailyNoteAppendFailureReason, message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = "DailyNoteAppendError";
    }
}

/**
 * 明确的内核拒绝可以返回失败；transport、timeout、abort、protocol/decode 等未知结果
 * 须交由共享 lv-kit 同本只读回查恢复，若仍未确认则抛出 DailyNoteCreateUnknownError。
 */
function isDefiniteDailyNoteCreateRejection(error: unknown): boolean {
    if (error instanceof KernelPermissionError) return true;
    if (!(error instanceof KernelResponseError)) return false;
    const message = error.responseMessage ?? error.message;
    // 只有明确的鉴权/参数/目标状态拒绝才可在未读回前直接失败；
    // 数据库、内部错误和未知 code 仍可能发生在提交之后，必须同本回查。
    return /field|parameter|argument|required|invalid|malformed|notebook.*(?:closed|not found|does not exist)|参数|必填|无效|非法|不存在|已关闭/i.test(message);
}

async function resolveOrCreateDailyNoteDocTarget(
    targetNb: string,
    dateStr: string,
): Promise<{ docId: string; isBackdateToToday: boolean } | null> {
    const todayStr = toLocalDateKey(new Date());
    if (dateStr !== todayStr) {
        const historicalDoc = await findDailyNoteDocument(targetNb, dateStr);
        if (historicalDoc?.docId) {
            return { docId: historicalDoc.docId, isBackdateToToday: false };
        }
        // 安全兜底：历史日期尚无日记文档时，写入今日日记并显式标注 [补记 YYYY-MM-DD]
        const todayFallback = await resolveOrCreateDailyNoteDocId(targetNb, todayStr);
        return todayFallback ? { docId: todayFallback, isBackdateToToday: true } : null;
    }
    const todayDocId = await resolveOrCreateDailyNoteDocId(targetNb, dateStr);
    return todayDocId ? { docId: todayDocId, isBackdateToToday: false } : null;
}

async function resolveOrCreateDailyNoteDocId(targetNb: string, dateStr: string): Promise<string | null> {
    const todayStr = toLocalDateKey(new Date());
    if (dateStr !== todayStr) {
        const historicalDoc = await findDailyNoteDocument(targetNb, dateStr);
        return historicalDoc?.docId || null;
    }

    return withDailyNoteLock(`siyuan-contacts:daily:${targetNb}:${dateStr}`, async () => {
        let unknownCreateError: unknown = null;
        const postFn = async (
            endpoint: string,
            payload: Record<string, unknown>,
        ): Promise<{ code: number; msg?: string; data?: any }> => {
            if (endpoint === "/api/filetree/createDailyNote") {
                const requestedNb = typeof payload?.notebook === "string" ? payload.notebook.trim() : "";
                if (!requestedNb || requestedNb !== targetNb) {
                    return { code: -1, msg: "目标日记本未核实，拒绝创建" };
                }
                try {
                    const createdId = await createDailyNote(targetNb);
                    return { code: 0, data: { id: createdId } };
                } catch (error) {
                    if (!isDefiniteDailyNoteCreateRejection(error)) {
                        unknownCreateError = error;
                    }
                    return {
                        code: error instanceof KernelResponseError || error instanceof KernelPermissionError
                            ? (error.code ?? -1)
                            : -1,
                        msg: error instanceof Error ? error.message : String(error),
                    };
                }
            }
            return diaryZoneKernelPost(endpoint, payload);
        };

        const probe = await findTodayDailyNoteProbe(targetNb, {
            postFn,
            strictNotebook: true,
            strictSprig: true,
        });
        if (probe.status === "found") {
            return probe.docId || null;
        }
        if (probe.status === "unknown") {
            return null;
        }
        if (probe.notebookId !== targetNb || probe.ymd !== dateStr) {
            return null;
        }

        const createdDocId = await findOrCreateTodayDailyNoteDocId(probe.notebookId, {
            postFn,
            expectedNotebookId: probe.notebookId,
            expectedYmd: probe.ymd,
            strictNotebook: true,
            strictSprig: true,
            skipPreLockProbe: true,
        });
        if (createdDocId) {
            return createdDocId;
        }
        if (unknownCreateError) {
            throw new DailyNoteCreateUnknownError(probe.notebookId, dateStr, { cause: unknownCreateError });
        }
        return null;
    });
}

export interface AppendInteractionToDailyNoteInput {
    personDocId: string;
    personName: string;
    localDate: string;
    type?: InteractionType;
    direction?: InteractionDirection;
    note?: string;
    occurredAt?: number;
    eventId?: string;
}

export async function appendInteractionToDailyNote(
    notebookId: string,
    input: AppendInteractionToDailyNoteInput,
): Promise<{ dailyDocId: string; blockId: string; anchorWarning?: DailyNoteAnchorWarning } | null> {
    const targetNb = await resolveSafeDailyNotebookId(notebookId);
    if (!targetNb || !input.personDocId || !input.localDate) return null;
    await assertNotebookWritable(targetNb, "写入日记");

    try {
        const resolved = await resolveOrCreateDailyNoteDocTarget(targetNb, input.localDate);
        if (!resolved) {
            throw new DailyNoteAppendError("create-failed", `未能创建或定位 ${input.localDate} 的日记文档，日记未写入`);
        }
        const { docId: dailyDocId, isBackdateToToday } = resolved;

        // 幂等校验：同 eventId 在目标日记已存在时直接复用，绝不重复追加
        if (input.eventId) {
            const safeEventId = input.eventId.replace(/'/g, "''");
            const existingRows = await querySql<{ id: string }>(
                `SELECT id FROM blocks WHERE root_id = '${dailyDocId}' AND (ial LIKE '%custom-lvct-event-id="${safeEventId}"%' OR ial LIKE '%custom-lv-event-id="${safeEventId}"%') LIMIT 1`,
            ).catch(() => [] as Array<{ id: string }>);
            if (existingRows.length > 0 && existingRows[0]?.id) {
                return { dailyDocId, blockId: existingRows[0].id };
            }
        }

        // 提取时分秒用于更精准的日记流水展示
        let occurredTimeStr: string | undefined;
        if (input.occurredAt) {
            const timeDate = new Date(input.occurredAt);
            if (!Number.isNaN(timeDate.getTime())) {
                const pad = (v: number) => String(v).padStart(2, "0");
                occurredTimeStr = `${pad(timeDate.getHours())}:${pad(timeDate.getMinutes())}`;
            }
        }

        const markdown = buildDailyNoteInteractionMarkdown({
            personDocId: input.personDocId,
            personName: input.personName,
            type: input.type,
            direction: input.direction,
            note: input.note,
            occurredTimeStr,
            ...(isBackdateToToday ? { backdateLabel: input.localDate } : {}),
        });

        let blockId = "";
        try {
            const zone = await ensureXiaolvDiaryZone(dailyDocId, { postFn: diaryZoneKernelPost });
            blockId = await insertBlockAfterMd(zone.anchorBlockId, dailyDocId, markdown);
        } catch {
            blockId = await appendBlockMd(dailyDocId, markdown);
        }
        const unifiedAttrs = buildXiaolvLifeLogAttrs({
            date: input.localDate,
            time: occurredTimeStr,
            type: `人脉互动-${input.type || "note"}`,
            body: `${input.personName}${input.note ? `：${input.note}` : ""}`,
            source: "siyuan-contacts",
            module: "interactions",
            eventId: input.eventId,
            target: input.personDocId,
            refDocId: input.personDocId,
            refDocTitle: input.personName,
        });
        const anchorWarning = await applyDiaryBlockAnchors(blockId, {
            ...unifiedAttrs,
            "custom-lv-biz-date": input.localDate,
            ...(input.eventId ? { "custom-lvct-event-id": input.eventId } : {}),
        }, "写入互动日记");
        await flushBlockIndex();
        return { dailyDocId, blockId, ...(anchorWarning ? { anchorWarning } : {}) };
    } catch (err) {
        if (err instanceof DailyNoteCreateUnknownError || err instanceof DailyNoteAppendError) throw err;
        if (isEncryptedNotebookError(err)) throw err;
        const detail = err instanceof Error ? err.message : String(err);
        throw new DailyNoteAppendError("write-failed", `日记写入失败：${detail}`, { cause: err });
    }
}

export interface AppendOccasionToDailyNoteInput {
    title: string;
    type?: string;
    date: string;
    place?: string;
    attendees: readonly { personDocId: string; name: string }[];
}

export async function appendOccasionToDailyNote(
    notebookId: string,
    input: AppendOccasionToDailyNoteInput,
): Promise<{ dailyDocId: string; blockId: string; anchorWarning?: DailyNoteAnchorWarning } | null> {
    const targetNb = await resolveSafeDailyNotebookId(notebookId);
    if (!targetNb || !input.title || !input.date) return null;
    await assertNotebookWritable(targetNb, "写入日记活动");

    try {
        const dailyDocId = await resolveOrCreateDailyNoteDocId(targetNb, input.date);
        if (!dailyDocId) return null;

        const markdown = buildDailyNoteOccasionMarkdown({
            title: input.title,
            type: input.type,
            date: input.date,
            place: input.place,
            attendees: input.attendees,
        });

        let blockId = "";
        try {
            const zone = await ensureXiaolvDiaryZone(dailyDocId, { postFn: diaryZoneKernelPost });
            blockId = await insertBlockAfterMd(zone.anchorBlockId, dailyDocId, markdown);
        } catch {
            blockId = await appendBlockMd(dailyDocId, markdown);
        }
        const unifiedAttrs = buildXiaolvLifeLogAttrs({
            date: input.date,
            type: `人脉活动-${input.type || "occasion"}`,
            body: input.title,
            source: "siyuan-contacts",
            module: "occasions",
        });
        const anchorWarning = await applyDiaryBlockAnchors(blockId, unifiedAttrs, "写入活动日记");
        await flushBlockIndex();
        return { dailyDocId, blockId, ...(anchorWarning ? { anchorWarning } : {}) };
    } catch (err) {
        if (err instanceof DailyNoteCreateUnknownError) throw err;
        if (isEncryptedNotebookError(err)) throw err;
        console.warn("[LvContacts] 追加多人活动到思源日记未完成（非阻塞）：", err);
        return null;
    }
}

/**
 * 配合 Task Horizon (任务视界) 落地：将客户拜访/跟进待办写入指定日期的日记文档，
 * 携带标准 custom-status, custom-priority, custom-completion-time 与名片反链 custom-remark。
 */
export async function appendFollowUpToDailyNote(
    notebookId: string,
    input: DiaryFollowUpTaskInput,
): Promise<{ dailyDocId: string; blockId: string; anchorWarning?: DailyNoteAnchorWarning } | null> {
    const targetNb = await resolveSafeDailyNotebookId(notebookId);
    if (!targetNb || !input.personDocId || !input.dueDate) return null;
    await assertNotebookWritable(targetNb, "写入日记跟进");

    try {
        const dailyDocId = await resolveOrCreateDailyNoteDocId(targetNb, input.dueDate);
        if (!dailyDocId) return null;

        const markdown = buildDailyNoteFollowUpTaskMarkdown(input);
        let blockId = "";
        try {
            const zone = await ensureXiaolvDiaryZone(dailyDocId, { postFn: diaryZoneKernelPost });
            blockId = await insertBlockAfterMd(zone.anchorBlockId, dailyDocId, markdown);
        } catch {
            blockId = await appendBlockMd(dailyDocId, markdown);
        }
        const unifiedAttrs = buildXiaolvLifeLogAttrs({
            date: input.dueDate,
            type: "人脉跟进",
            body: `${input.personName}：${input.title}`,
            source: "siyuan-contacts",
            module: "followups",
            target: input.personDocId,
            refDocId: input.personDocId,
            refDocTitle: input.personName,
        });
        const anchorWarning = await applyDiaryBlockAnchors(blockId, unifiedAttrs, "写入跟进日记");
        await flushBlockIndex();
        return { dailyDocId, blockId, ...(anchorWarning ? { anchorWarning } : {}) };
    } catch (err) {
        if (err instanceof DailyNoteCreateUnknownError) throw err;
        if (isEncryptedNotebookError(err)) throw err;
        console.warn("[LvContacts] 追加跟进待办到思源日记未完成（非阻塞）：", err);
        return null;
    }
}

/**
 * 根据互动事件 ID 精确定位并删除思源日记中的对应行（改删同步 P3）
 * 查询限定本插件生命日志来源，并在删除前读回块属性核实归属，杜绝误删其他插件或用户日记行。
 */
export async function removeDailyNoteInteractionByEventId(eventId: string): Promise<boolean> {
    if (!eventId) return false;
    try {
        const safeEventId = eventId.replace(/'/g, "''");
        const rows = await querySql<{ id: string; ial?: string }>(
            `SELECT id, ial FROM blocks WHERE (ial LIKE '%custom-lv-life-source="siyuan-contacts"%' OR ial LIKE '%custom-lv-source="siyuan-contacts"%') AND (ial LIKE '%custom-lvct-event-id="${safeEventId}"%' OR ial LIKE '%custom-lv-event-id="${safeEventId}"%') LIMIT 2`
        );
        if (!rows || rows.length !== 1) return false;
        const blockId = rows[0].id;
        const attrs = await getBlockAttrs(blockId);
        const ownerSource = attrs["custom-lv-life-source"] || attrs["custom-lv-source"];
        const ownerEventId = attrs["custom-lvct-event-id"] || attrs["custom-lv-event-id"];
        if (ownerSource !== "siyuan-contacts" || ownerEventId !== eventId) {
            return false;
        }
        await assertBlocksWritable([blockId], "删除日记互动记录");
        await deleteBlock(blockId);
        await flushBlockIndex();
        return true;
    } catch (err) {
        if (isEncryptedNotebookError(err)) throw err;
        console.warn(`[LvContacts] 从日记中移除互动行失败 (${eventId}):`, err);
        return false;
    }
}

export interface UpdateDailyNoteInteractionInput {
    oldEventId: string;
    newEventId: string;
    personDocId: string;
    personName: string;
    type?: InteractionType;
    direction?: InteractionDirection;
    note?: string;
    occurredAt?: number;
}

/**
 * 根据旧互动事件 ID 精确定位并就地更新思源日记中的对应行文本及事件 ID 锚点（改删同步 P3）
 */
export async function updateDailyNoteInteractionByEventId(
    input: UpdateDailyNoteInteractionInput,
): Promise<boolean> {
    if (!input.oldEventId) return false;
    try {
        const safeOldId = input.oldEventId.replace(/'/g, "''");
        const rows = await querySql<{ id: string; ial?: string }>(
            `SELECT id, ial FROM blocks WHERE (ial LIKE '%custom-lv-life-source="siyuan-contacts"%' OR ial LIKE '%custom-lv-source="siyuan-contacts"%') AND (ial LIKE '%custom-lvct-event-id="${safeOldId}"%' OR ial LIKE '%custom-lv-event-id="${safeOldId}"%') LIMIT 2`
        );
        if (!rows || rows.length !== 1) return false;
        const blockId = rows[0].id;
        const attrs = await getBlockAttrs(blockId);
        const ownerSource = attrs["custom-lv-life-source"] || attrs["custom-lv-source"];
        const ownerEventId = attrs["custom-lvct-event-id"] || attrs["custom-lv-event-id"];
        if (ownerSource !== "siyuan-contacts" || ownerEventId !== input.oldEventId) {
            return false;
        }

        await assertBlocksWritable([blockId], "更新日记互动记录");

        let occurredTimeStr: string | undefined;
        if (input.occurredAt) {
            const timeDate = new Date(input.occurredAt);
            if (!Number.isNaN(timeDate.getTime())) {
                const pad = (v: number) => String(v).padStart(2, "0");
                occurredTimeStr = `${pad(timeDate.getHours())}:${pad(timeDate.getMinutes())}`;
            }
        }

        const markdown = buildDailyNoteInteractionMarkdown({
            personDocId: input.personDocId,
            personName: input.personName,
            type: input.type,
            direction: input.direction,
            note: input.note,
            occurredTimeStr,
        });

        await updateBlockMd(blockId, markdown);
        if (input.newEventId !== input.oldEventId) {
            await setBlockAttrs(blockId, { "custom-lvct-event-id": input.newEventId });
        }
        await flushBlockIndex();
        return true;
    } catch (err) {
        if (isEncryptedNotebookError(err)) throw err;
        console.warn(`[LvContacts] 更新日记中互动行失败 (${input.oldEventId}):`, err);
        return false;
    }
}
