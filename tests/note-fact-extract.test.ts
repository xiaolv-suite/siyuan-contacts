import { test } from "node:test";
import assert from "node:assert/strict";
import {
    extractNoteFactCandidates,
    mergeFactsWithoutDuplicates,
    normalizeSelectedNoteFacts,
    noteFactDedupeKey,
} from "../src/domain/note-fact-extract.ts";
import type { PersonFactItem } from "../src/domain/doc-section.ts";

const fact = (overrides: Partial<PersonFactItem>): PersonFactItem => ({
    id: "fact-1",
    category: "preference",
    text: "喜欢浅烘手冲咖啡",
    date: "2026-12-29",
    ...overrides,
});

test("extractNoteFactCandidates：复用 extractFactsFromText 并标注喜好/忌口", () => {
    const candidates = extractNoteFactCandidates("2023 年峰会认识，关注数字疗法；对花生严重过敏，喜欢浅烘手冲咖啡。", "2026-12-29");
    assert.equal(candidates.length, 2);
    const taboo = candidates.find((item) => item.text.includes("花生严重过敏"));
    const pref = candidates.find((item) => item.text.includes("浅烘手冲咖啡"));
    assert.ok(taboo && pref);
    assert.equal(taboo.category, "preference");
    assert.equal(taboo.isTaboo, true);
    assert.equal(pref.category, "preference");
    assert.equal(Boolean(pref.isTaboo), false);
    assert.ok(candidates.every((item) => item.date === "2026-12-29"));
    assert.equal(new Set(candidates.map((item) => item.id)).size, candidates.length);
});

test("extractNoteFactCandidates：空输入 / 无要点备注返回空候选", () => {
    assert.deepEqual(extractNoteFactCandidates("", "2026-12-29"), []);
    assert.deepEqual(extractNoteFactCandidates("   ", "2026-12-29"), []);
    assert.deepEqual(extractNoteFactCandidates("今天天气不错，吃了午饭", "2026-12-29"), []);
});

test("normalizeSelectedNoteFacts：去空白、去重并保留勾选顺序", () => {
    const selected = [
        fact({ id: "a", text: "  喜欢浅烘手冲咖啡  " }),
        fact({ id: "b", text: "喜欢浅烘手冲咖啡" }),
        fact({ id: "c", text: "   ", category: "quote" }),
        fact({ id: "d", text: "对花生严重过敏", isTaboo: true }),
    ];
    const normalized = normalizeSelectedNoteFacts(selected);
    assert.deepEqual(normalized.map((item) => item.text), ["喜欢浅烘手冲咖啡", "对花生严重过敏"]);
    assert.equal(normalized[1].isTaboo, true);
});

test("mergeFactsWithoutDuplicates：保留既有事实，只追加未重复要点且重试幂等", () => {
    const existing = [
        fact({ id: "old-1", category: "background", text: "毕业于清华大学" }),
        fact({ id: "old-2", category: "preference", text: "喜欢浅烘手冲咖啡" }),
    ];
    const additions = [
        fact({ id: "new-1", category: "preference", text: " 喜欢浅烘手冲咖啡 ", isTaboo: true }),
        fact({ id: "new-2", category: "preference", text: "对花生严重过敏", isTaboo: true }),
        fact({ id: "new-3", category: "fact", text: "下个月计划去新加坡出差" }),
    ];
    const merged = mergeFactsWithoutDuplicates(existing, additions);
    assert.deepEqual(merged.map((item) => item.text), ["对花生严重过敏", "下个月计划去新加坡出差", "毕业于清华大学", "喜欢浅烘手冲咖啡"]);
    assert.equal(merged[0].category, "preference");
    assert.equal(merged[0].isTaboo, true);
    // 失败重试 / 并发基线：对合并后的列表再次应用同一批 additions 不应产生重复项。
    const retried = mergeFactsWithoutDuplicates(merged, additions);
    assert.deepEqual(retried.map((item) => item.id), merged.map((item) => item.id));
    assert.equal(noteFactDedupeKey(merged[0]), noteFactDedupeKey(additions[1]));
});
