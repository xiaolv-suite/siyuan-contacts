/**
 * Selection-to-Interaction 划词转互动领域解析器
 * 纯函数：全名预选匹配、拼音简拼搜索、载荷构建（含双链）与焦点归还
 */
import type { ContactSummary } from "./person.ts";
import type { InteractionType } from "./interactions.ts";
import { toLocalDateKey } from "./interactions.ts";
import { matchesContactQuery } from "./contact-search.ts";

export interface SelectionInteractionPayload {
    personDocId: string;
    personName: string;
    note: string;
    type: InteractionType;
    occurredAt: number;
    localDate: string;
    blockId?: string;
    externalRef?: string;
}

/**
 * 1. 全名与别名预选解析：从选中文本中寻找匹配的人物
 * 若选区文本包含库内联系人全名（或已知别名），自动选出最匹配的人物（更长匹配优先，同长度出现早者优先）。
 */
export function resolvePreselectedPerson(
    people: readonly ContactSummary[],
    text: string,
): ContactSummary | null {
    if (!text || !text.trim() || !people || people.length === 0) return null;
    const cleanText = text.trim();
    let bestMatch: { person: ContactSummary; length: number; index: number } | null = null;

    for (const person of people) {
        const name = person.name.trim();
        if (name.length >= 2) {
            const idx = cleanText.indexOf(name);
            if (idx !== -1) {
                if (!bestMatch || name.length > bestMatch.length || (name.length === bestMatch.length && idx < bestMatch.index)) {
                    bestMatch = { person, length: name.length, index: idx };
                }
            }
        }
        if (person.aliasProfile?.state === "known") {
            for (const alias of person.aliasProfile.values) {
                const aliasTrim = alias.trim();
                if (aliasTrim.length >= 2) {
                    const idx = cleanText.indexOf(aliasTrim);
                    if (idx !== -1) {
                        if (!bestMatch || aliasTrim.length > bestMatch.length || (aliasTrim.length === bestMatch.length && idx < bestMatch.index)) {
                            bestMatch = { person, length: aliasTrim.length, index: idx };
                        }
                    }
                }
            }
        }
    }

    return bestMatch?.person ?? null;
}

/**
 * 2. 联系人快速搜索（共享全要素多维检索：拼音首字母 + 姓名 + 别名 + 单位部门职位 + 地区 + 全渠道）
 */
export function searchPeopleForSelection(
    people: readonly ContactSummary[],
    query: string,
): ContactSummary[] {
    if (!query.trim()) return [...people];
    return people.filter((person) => matchesContactQuery(person, query));
}

/**
 * 3. 智能推断推荐互动方式：选区文本若含拨打/电话 -> call，含微信/聊/信息 -> message，否则默认为 meeting
 */
export function inferInteractionTypeFromText(text: string): InteractionType {
    if (!text) return "meeting";
    if (/(电话|通话|拨打|致电|电联|呼叫)/i.test(text)) return "call";
    if (/(微信|发消息|发信息|留言|私信|微聊|聊天|企微)/i.test(text)) return "message";
    return "meeting";
}

/**
 * 4. 构建互动写入载荷（包含 siyuan://blocks/${blockId} 双链）
 */
export function buildSelectionInteractionPayload(params: {
    person: ContactSummary;
    note: string;
    type: InteractionType;
    blockId?: string;
    occurredAt?: number;
}): SelectionInteractionPayload {
    const occurredAt = params.occurredAt ?? Date.now();
    const localDate = toLocalDateKey(new Date(occurredAt));
    const trimmedNote = params.note.trim();
    const blockId = params.blockId?.trim();
    const backlink = blockId ? `siyuan://blocks/${blockId}` : undefined;
    const formattedNote = backlink && !trimmedNote.includes("siyuan://blocks/")
        ? (trimmedNote ? `${trimmedNote} [🔗 原文](${backlink})` : `[🔗 原文](${backlink})`)
        : trimmedNote;

    return {
        personDocId: params.person.docId,
        personName: params.person.name,
        note: formattedNote,
        type: params.type,
        occurredAt,
        localDate,
        blockId,
        externalRef: blockId ? `block:${blockId}` : undefined,
    };
}

/**
 * 5. 判定划词转互动是否应默认跳过写回当日日记（避免把已有日记或已有反链笔记块重复抄写进日记）
 */
export function shouldSkipDailyNoteSyncForSelection(params: {
    isDailyNoteDoc?: boolean;
    isBacklinkBlock?: boolean;
    sourceText?: string;
    personDocId?: string;
}): boolean {
    if (params.isDailyNoteDoc || params.isBacklinkBlock) return true;
    const text = params.sourceText ?? "";
    const docId = params.personDocId?.trim();
    if (docId && (text.includes(`((${docId}`) || text.includes(`siyuan://blocks/${docId}`))) {
        return true;
    }
    return false;
}

/**
 * 6. 焦点交还编辑器（原元素若在 DOM 则聚焦，若不在则回落至 protyle）
 */
export function restoreFocusToEditor(
    previousActive: HTMLElement | null,
    protyleElement?: HTMLElement | null,
): void {
    if (previousActive && previousActive.isConnected) {
        try {
            previousActive.focus({ preventScroll: true });
            return;
        } catch {}
    }
    if (protyleElement && protyleElement.isConnected) {
        const wysiwyg = protyleElement.querySelector<HTMLElement>(".protyle-wysiwyg") || protyleElement;
        try {
            wysiwyg.focus({ preventScroll: true });
        } catch {}
    }
}
