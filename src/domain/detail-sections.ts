/**
 * 人物详情页「完整档案」区块排序、计数与「个人备注」阅读裁切纯函数。
 */

export type RecordGroupKey = "identity" | "memory" | "social" | "assets";

export const RECORD_GROUP_BASE_ORDER: readonly RecordGroupKey[] = [
    "identity",
    "memory",
    "social",
    "assets",
] as const;

export interface RecordGroupMeta {
    key: RecordGroupKey;
    title: string;
    anchorLabel: string;
    count: number;
    hasContent: boolean;
}

export interface OrderedRecordGroupsResult {
    populated: RecordGroupMeta[];
    empty: RecordGroupMeta[];
    ordered: RecordGroupMeta[];
}

export function orderRecordGroups(
    groups: readonly RecordGroupMeta[],
    autoSortPopulated: boolean,
): OrderedRecordGroupsResult {
    const byKey = new Map(groups.map((g) => [g.key, g]));
    const baseOrdered = RECORD_GROUP_BASE_ORDER
        .map((k) => byKey.get(k))
        .filter((g): g is RecordGroupMeta => Boolean(g));
    if (!autoSortPopulated) {
        return {
            populated: baseOrdered,
            empty: [],
            ordered: baseOrdered,
        };
    }
    const populated = baseOrdered.filter((g) => g.hasContent);
    const empty = baseOrdered.filter((g) => !g.hasContent);
    return {
        populated,
        empty,
        ordered: [...populated, ...empty],
    };
}

export const PERSON_NOTE_CLAMP_LINES = 12;

export function countPersonNoteLines(note: string): number {
    if (!note) return 0;
    return note.replace(/\r\n?/g, "\n").split("\n").length;
}

export function shouldClampPersonNote(
    note: string,
    expanded: boolean,
    overflowsVisualLimit = false,
): boolean {
    if (expanded || !note.trim()) return false;
    return countPersonNoteLines(note) > PERSON_NOTE_CLAMP_LINES || overflowsVisualLimit;
}
