import test from "node:test";
import assert from "node:assert/strict";

import { formatPreMeetingBriefDailyNote, type PreMeetingBrief } from "../src/domain/pre-meeting-brief.ts";
import { channelsSectionMarkdown, followupsSectionMarkdown } from "../src/domain/doc-section.ts";
import { buildFlashcardDocumentMarkdown } from "../src/domain/flashcards.ts";
import type { ContactSummary } from "../src/domain/person.ts";
import { hasConsecutiveIalLines, parseIalAttrMap } from "../src/libs/core/lv-ial.ts";
import { isLvFetchTimeoutError } from "../src/libs/core/lv-http.ts";
import { fetchLocalMapAssetJson } from "../src/api/map-asset.ts";

function ialLineOf(text: string, contains: string): string {
    const line = text.split(/\r?\n/).find((l) => l.startsWith("{:") && l.includes(contains));
    assert.ok(line, `IAL line containing ${contains} not found`);
    return line;
}

test("T-W2-16 contacts: 会前速览 IAL 转义往返且防注入", () => {
    const brief: PreMeetingBrief = {
        personName: '张"三<&>\n{: evil="1" }',
        lastMetText: "无",
        recentInteractions: [],
        relationshipCircle: "常规",
        statusSummary: "良好",
        originText: "未记录",
        dietAndPreferences: [],
        taboos: [],
        sharedNetwork: [],
        pendingPromises: [],
        topics: [],
        openExchanges: [],
        icebreakerOpener: "你好",
    };
    const md = formatPreMeetingBriefDailyNote(brief);
    assert.equal(hasConsecutiveIalLines(md), false);
    assert.equal(md.split(/\r?\n/).some((l) => l === '{: evil="1" }'), false);
    const line = ialLineOf(md, "meeting-brief");
    const attrs = parseIalAttrMap(line);
    assert.equal(attrs["custom-type"], "meeting-brief");
    assert.equal(attrs["custom-person"], '张"三<&> {: evil="1" }');
    assert.equal(md.includes("&amp;quot;"), false);
});

test("T-W2-16 contacts: 跟进任务 remark 与通讯渠道 IAL 转义往返", () => {
    const personDocId = "20261016000000-abc1234";
    const personName = '王"总&<x>';
    const followMd = followupsSectionMarkdown([
        {
            id: "fu-1",
            personDocId,
            title: "发资料",
            dueDate: "2026-11-08",
            status: "pending",
            createdAt: 1,
            updatedAt: 1,
        },
    ], personDocId, personName);
    assert.equal(hasConsecutiveIalLines(followMd), false);
    const followLine = followMd.split(/\r?\n/).find((l) => l.startsWith("- [ ]")) ?? "";
    assert.ok(followLine);
    const ialIndex = followLine.indexOf("{: ");
    assert.ok(ialIndex > 0);
    const attrs = parseIalAttrMap(followLine.slice(ialIndex));
    assert.equal(attrs["custom-status"], "todo");
    assert.equal(attrs["custom-priority"], "medium");
    assert.equal(attrs["custom-completion-time"], "2026-11-08");
    assert.equal(attrs["custom-remark"], `(( ${personDocId} '王"总&<x>名片' ))`);
    assert.equal(followLine.includes('custom-remark="(( ' + personDocId + " '王\"总"), false);

    const evilId = 'c"&<1>\n{: injected="x" }';
    const channelsMd = channelsSectionMarkdown([
        { id: evilId, type: "phone", label: "手机", value: "13800138000" },
    ]);
    assert.equal(hasConsecutiveIalLines(channelsMd), false);
    const channelLine = ialLineOf(channelsMd, "custom-lvct-channel-id");
    const channelAttrs = parseIalAttrMap(channelLine);
    assert.equal(channelAttrs["custom-lvct-channel-id"], 'c"&<1> {: injected="x" }');
});

test("T-W2-16 contacts: 闪卡 IAL 标题/卡包转义往返不二次转义", () => {
    const person: ContactSummary = {
        docId: "doc-fc1",
        itemId: "item-fc1",
        name: "测试人",
        phone: "",
        email: "",
        wechat: "",
        website: "",
        birthday: "",
        isLunar: false,
        group: "",
        tags: [],
        relatedItemIds: [],
    };
    const md = buildFlashcardDocumentMarkdown(
        person,
        [{
            id: "c1",
            category: "fact",
            title: "事实",
            prompt: '问 "A&B"\n第二行 <x>',
            answer: "答",
        }],
        '卡"包&<>',
    );
    assert.equal(hasConsecutiveIalLines(md), false);
    const titleAttrs = parseIalAttrMap(ialLineOf(md, "custom-riff-title"));
    assert.equal(titleAttrs["custom-riff-title"], '问 "A&B" 第二行 <x>');
    const deckAttrs = parseIalAttrMap(ialLineOf(md, "custom-riff-decks"));
    assert.equal(deckAttrs["custom-riff-decks"], '卡"包&<>');
    assert.equal(md.includes("&amp;quot;"), false);
});

test("T-W2-16 contacts: 离线地图超时抛出 LvFetchTimeoutError 并 abort 底层 fetch", async () => {
    let aborted = false;
    let seenSignal: AbortSignal | null = null;
    const hangingFetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
        seenSignal = init?.signal ?? null;
        return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
                aborted = true;
                reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
            });
        });
    }) as typeof fetch;
    let caught: unknown;
    try {
        await fetchLocalMapAssetJson(["/maps/a.json"], { fetchImpl: hangingFetch, timeoutMs: 20 });
    } catch (error) {
        caught = error;
    }
    assert.equal(isLvFetchTimeoutError(caught), true);
    assert.equal(aborted, true);
    assert.ok(seenSignal instanceof AbortSignal);
    assert.match((caught as Error).message, /请求超时（20ms）.*\/maps\/a\.json/);
});
