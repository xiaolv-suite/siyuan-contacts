/**
 * E-30 群体活动与场合实体服务层（Occasions & Multi-attendee Clustering Service）
 * 支持群体活动创建、自动为所有参与者派生互动事件、列表查询与删除。
 */

import type { Plugin } from "siyuan";
import {
    deriveOccasionInteractionEvents,
    newOccasionId,
    validateOccasion,
    type OccasionEntity,
    type OccasionType,
    type OccasionAttendee,
} from "../domain/occasion-cluster.ts";
import {
    listOccasionEntities,
    removeOccasionEntity,
    saveOccasionEntity,
    updateOccasionEntity,
} from "../data/occasions.ts";
import {
    appendInteractionBatch,
    deleteInteraction,
    loadInteractionStoreStrict,
    removeInteractionsByExternalRef,
} from "../data/interactions.ts";
import { appendOccasionToDailyNote } from "./diary";
import type { ContactsSettings } from "../domain/model";
import { findBlockIdByCustomAttr, upsertMarkedBlock, deleteBlock } from "../api/blocks.ts";
import { buildOccasionMarkdown, occasionMarkerAttr } from "../domain/occasion-links.ts";

export interface CreateOccasionInput {
    title: string;
    type: OccasionType;
    date: string;
    endDate?: string;
    place?: string;
    sourceDocId?: string;
    attendees: OccasionAttendee[];
    exchangeIds?: string[];
    note?: string;
    /** 是否自动为所有参与者派生时间线互动事件（默认 true） */
    deriveInteractions?: boolean;
    /** 是否在关联的思源主文档中同步受控参与人脉摘要块（默认有 sourceDocId 且此项不为 false 时执行） */
    syncDocumentBlock?: boolean;
}

export interface UpdateOccasionOptions {
    /** 是否同步派生互动事件；未指定时跟随 input.deriveInteractions（默认 true）。 */
    syncInteractions?: boolean;
    /** 是否同步主文档受控区块；未指定时跟随 input.syncDocumentBlock（默认 true）。 */
    syncDocument?: boolean;
}

export interface DeleteOccasionOptions {
    /** 删除活动时同时移除其派生的全部互动记录（默认 false，保留互动时间线）。 */
    removeDerivedInteractions?: boolean;
}

/** 无显式 plugin 句柄时从宿主插件表解析人脉插件实例（低频分包组件直调编辑/删除时使用）。 */
function resolveOccasionPlugin(plugin?: Plugin): Plugin {
    const usable = (candidate: unknown): candidate is Plugin =>
        Boolean(candidate) && typeof (candidate as Plugin).loadData === "function" && typeof (candidate as Plugin).saveData === "function";
    if (usable(plugin)) return plugin;
    const host = globalThis as { window?: { siyuan?: { ws?: { app?: { plugins?: unknown[] } } } } };
    const plugins = host.window?.siyuan?.ws?.app?.plugins;
    if (Array.isArray(plugins)) {
        const candidates = plugins.filter(usable);
        const hit = candidates.find((item) => (item as { name?: unknown }).name === "siyuan-contacts");
        if (hit) return hit;
    }
    throw new Error("人脉插件实例尚未就绪，无法读取或保存活动记录；请重新加载人脉插件后重试");
}

/**
 * 创建群体活动实体：
 * 1. 严格业务与安全校验；
 * 2. 保存到 occasions.json；
 * 3. 若 deriveInteractions 为 true，调用 deriveOccasionInteractionEvents 为各参与者派生互动事件并批量写入 interaction-events.json；
 * 4. 若指定了 sourceDocId 且 syncDocumentBlock !== false，在思源主文档中幂等插入/更新受控参与人脉双链块；
 * 5. 返回新建的场合实体。
 */
export async function createOccasion(
    plugin: Plugin,
    input: CreateOccasionInput,
): Promise<OccasionEntity> {
    const now = Date.now();
    const occasion: OccasionEntity = {
        id: newOccasionId(),
        title: input.title.trim(),
        type: input.type,
        date: input.date,
        endDate: input.endDate,
        place: input.place?.trim() || undefined,
        sourceDocId: input.sourceDocId,
        attendees: input.attendees,
        exchangeIds: input.exchangeIds,
        note: input.note?.trim() || undefined,
        createdAt: now,
        updatedAt: now,
    };

    const errors = validateOccasion(occasion);
    if (errors.length > 0) {
        throw new Error(`创建群体活动失败：${errors.join("；")}`);
    }

    await saveOccasionEntity(plugin, occasion);

    if (input.deriveInteractions !== false) {
        const events = deriveOccasionInteractionEvents(occasion);
        await appendInteractionBatch(plugin, events);
    }

    // 关联思源主文档受控双链块投影
    if (input.syncDocumentBlock !== false && occasion.sourceDocId) {
        try {
            await projectOccasionToDocument(occasion);
        } catch (error) {
            console.warn("[LvContacts] 场合文档受控块投影失败:", error);
        }
    }

    // 安全同步至当日思源日记（带全体参与人双链，非阻塞）
    const pluginSettings = (plugin as Plugin & { settings?: ContactsSettings }).settings;
    if (pluginSettings?.notebookId && occasion.date) {
        void appendOccasionToDailyNote(pluginSettings.notebookId, {
            title: occasion.title,
            type: occasion.type,
            date: occasion.date,
            place: occasion.place,
            attendees: occasion.attendees.map((a) => ({ personDocId: a.personDocId, name: a.name })),
        }).catch(() => {});
    }

    return occasion;
}

/**
 * 将群体活动（Occasion）参与者信息投影到关联的思源笔记文档正文：
 * 采用受控双链标记块机制（带 custom-lvct-occasion-${occasionId} 属性），
 * 原地幂等覆盖或在文档末尾追加，确保思源原生反链面板与双链网络可正确索引。
 */
export async function projectOccasionToDocument(
    occasion: OccasionEntity,
    targetDocId?: string,
): Promise<{ docId: string; attrName: string } | null> {
    const docId = (targetDocId || occasion.sourceDocId || "").trim();
    if (!docId) return null;

    const attrName = occasionMarkerAttr(occasion.id);
    const projection = {
        sourceDocId: docId,
        sourceLabel: occasion.title,
        date: occasion.date,
        place: occasion.place,
        note: occasion.note,
        people: occasion.attendees.map((a) => ({
            docId: a.personDocId,
            name: a.name,
        })),
    };
    const markdown = buildOccasionMarkdown("source", projection);

    const existingId = await findBlockIdByCustomAttr(docId, attrName);
    await upsertMarkedBlock(docId, attrName, markdown, existingId);
    return { docId, attrName };
}

/**
 * 移除文档中对应场合的受控标记块（例如删除场合实体时清理）
 */
export async function removeOccasionDocumentProjection(
    occasion: OccasionEntity,
    targetDocId?: string,
): Promise<boolean> {
    const docId = (targetDocId || occasion.sourceDocId || "").trim();
    if (!docId) return false;

    const attrName = occasionMarkerAttr(occasion.id);
    const existingId = await findBlockIdByCustomAttr(docId, attrName);
    if (existingId) {
        await deleteBlock(existingId);
        return true;
    }
    return false;
}

/** 列出所有群体活动记录 */
export async function listOccasions(plugin: Plugin): Promise<OccasionEntity[]> {
    return listOccasionEntities(plugin);
}

/**
 * 编辑已有活动实体：接通 updateOccasionEntity（内部 updateOccasionInStore 校验落盘），
 * 并按需重算派生互动事件与同步主文档受控区块。
 */
export async function updateOccasion(
    plugin: Plugin | undefined,
    occasionId: string,
    input: Partial<CreateOccasionInput>,
    options: UpdateOccasionOptions = {},
): Promise<OccasionEntity> {
    const activePlugin = resolveOccasionPlugin(plugin);
    const before = (await listOccasionEntities(activePlugin)).find((item) => item.id === occasionId);
    if (!before) throw new Error("活动记录不存在或已被删除，无法编辑");

    const patch: Partial<Omit<OccasionEntity, "id" | "createdAt">> = {};
    if ("title" in input) patch.title = String(input.title ?? "").trim();
    if ("type" in input) patch.type = input.type as OccasionType;
    if ("date" in input) patch.date = String(input.date ?? "");
    if ("endDate" in input) patch.endDate = input.endDate?.trim() || undefined;
    if ("place" in input) patch.place = input.place?.trim() || undefined;
    if ("sourceDocId" in input) patch.sourceDocId = input.sourceDocId?.trim() || undefined;
    if ("attendees" in input) patch.attendees = input.attendees ?? [];
    if ("exchangeIds" in input) patch.exchangeIds = input.exchangeIds;
    if ("note" in input) patch.note = input.note?.trim() || undefined;

    const updatedList = await updateOccasionEntity(activePlugin, occasionId, patch);
    const updated = updatedList.find((item) => item.id === occasionId) ?? { ...before, ...patch, updatedAt: Date.now() };

    const syncDocument = options.syncDocument ?? (input.syncDocumentBlock !== false);
    if (syncDocument) {
        if (before.sourceDocId && before.sourceDocId !== updated.sourceDocId) {
            await removeOccasionDocumentProjection(before).catch(() => false);
        }
        if (updated.sourceDocId) {
            try {
                await projectOccasionToDocument(updated);
            } catch (error) {
                console.warn("[LvContacts] 编辑活动后文档受控块投影失败:", error);
            }
        }
    }

    const deriveInteractions = options.syncInteractions
        ?? (typeof input.deriveInteractions === "boolean" ? input.deriveInteractions : true);
    const affectedDocIds = new Set([
        ...before.attendees.map((attendee) => attendee.personDocId),
        ...updated.attendees.map((attendee) => attendee.personDocId),
    ]);
    if (deriveInteractions) {
        // 先读取待替换的旧派生事件，再先写新事件、成功后才墓碑旧事件：
        // 1) 批量追加失败时旧互动全部保留；2) 未勾选自动派生时不触碰既有互动时间线。
        const oldDerivedEvents = (await loadInteractionStoreStrict(activePlugin)).events.filter(
            (event) => event.externalRef === occasionId && affectedDocIds.has(event.personDocId),
        );
        const events = deriveOccasionInteractionEvents(updated).map((event, index) => ({
            ...event,
            // 更新后的派生事件使用新 ID，避免被旧事件移除产生的墓碑拦截。
            id: `${event.id}-u${updated.updatedAt.toString(36)}${index > 0 ? `-${index}` : ""}-${Math.random().toString(36).slice(2, 6)}`,
        }));
        await appendInteractionBatch(activePlugin, events, { allowSameExternalRef: true, replaceSameIdentity: true });
        for (const oldEvent of oldDerivedEvents) {
            await deleteInteraction(activePlugin, oldEvent.id, oldEvent.personDocId);
        }
    }

    return updated;
}

/** 删除群体活动记录，并自动清理在思源主文档中的受控标记块；可选同时移除派生的互动记录 */
export async function deleteOccasion(
    plugin: Plugin | undefined,
    occasionId: string,
    options: DeleteOccasionOptions = {},
): Promise<void> {
    const activePlugin = resolveOccasionPlugin(plugin);
    const occasions = await listOccasionEntities(activePlugin);
    const target = occasions.find((o) => o.id === occasionId);
    await removeOccasionEntity(activePlugin, occasionId);
    if (target?.sourceDocId) {
        try {
            await removeOccasionDocumentProjection(target);
        } catch {
            // 忽略未找到块或文档权限不足情况
        }
    }
    if (options.removeDerivedInteractions) {
        const attendeeIds = new Set(target?.attendees.map((attendee) => attendee.personDocId).filter(Boolean) ?? []);
        for (const personDocId of attendeeIds) {
            await removeInteractionsByExternalRef(activePlugin, personDocId, occasionId);
        }
    }
}
