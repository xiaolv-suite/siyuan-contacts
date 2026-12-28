/**
 * topic#195 第四步（12.55）：从备注提炼结构化要点候选。
 * 复用既有 extractFactsFromText，只负责候选规范化、忌口标注与写入去重；
 * 真正写入始终由用户在候选列表中逐项勾选并确认后才触发。
 */
import { extractFactsFromText } from "./fact-extraction.ts";
import type { PersonFactItem } from "./doc-section.ts";

const TABOO_PATTERN = /过敏|忌口|不吃|素食|吃素/;

/** 从备注文本生成结构化要点候选（含日期与去重）；不会写入任何存储。 */
export function extractNoteFactCandidates(note: string, dateStr: string): PersonFactItem[] {
    const trimmed = note.trim();
    if (!trimmed) return [];
    return extractFactsFromText(trimmed, dateStr).map((fact) => {
        if (fact.category === "preference" && TABOO_PATTERN.test(fact.text)) {
            return { ...fact, isTaboo: true };
        }
        return fact;
    });
}

/** 同一类别 + 同一文本视为同一条要点，用于取消重复选择与失败重试幂等。 */
export function noteFactDedupeKey(fact: Pick<PersonFactItem, "category" | "text">): string {
    return `${fact.category}|${fact.text.trim().toLocaleLowerCase()}`;
}

/** 规范化用户勾选的要点：去空白、去重并保留原始顺序。 */
export function normalizeSelectedNoteFacts(selected: readonly PersonFactItem[]): PersonFactItem[] {
    const seen = new Set<string>();
    const result: PersonFactItem[] = [];
    for (const fact of selected) {
        const text = fact.text.trim();
        if (!text) continue;
        const normalized: PersonFactItem = { ...fact, text };
        const key = noteFactDedupeKey(normalized);
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(normalized);
    }
    return result;
}

/** 将勾选要点合入当前事实列表：保留既有全部事实，仅追加未重复的新要点。 */
export function mergeFactsWithoutDuplicates(
    current: readonly PersonFactItem[],
    additions: readonly PersonFactItem[],
): PersonFactItem[] {
    const existing = new Set(current.map((fact) => noteFactDedupeKey(fact)));
    const fresh: PersonFactItem[] = [];
    for (const fact of normalizeSelectedNoteFacts(additions)) {
        const key = noteFactDedupeKey(fact);
        if (existing.has(key)) continue;
        existing.add(key);
        fresh.push(fact);
    }
    return [...fresh, ...current];
}
