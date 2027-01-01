import { test } from "node:test";
import assert from "node:assert/strict";
import { setKernelTransport } from "../src/api/client.ts";
import {
    readMarkedBlocksByRoots,
    findDuplicateMarkedAttrs,
    findOutgoingLinkRoots,
} from "../src/api/blocks.ts";

const makeId = (n: number): string => `202612011200${String(Math.floor(n / 100)).padStart(2, "0")}-${String(n).padStart(7, "0")}`;

test("B3 readMarkedBlocksByRoots：假内核对无 LIMIT 截断至 64 行时，200 篇文档与同篇重复标记均完整回读", async (t) => {
    const docs = Array.from({ length: 200 }, (_, i) => makeId(i + 1));
    const blocks = docs.flatMap((rootId, i) => {
        const primary = {
            id: makeId(1000 + i * 2),
            root_id: rootId,
            markdown: `doc-${i + 1}`,
            ial: `{: id="${makeId(1000 + i * 2)}" custom-lvct-profile="1"}`,
        };
        if (i < 10) {
            return [
                primary,
                {
                    id: makeId(1000 + i * 2 + 1),
                    root_id: rootId,
                    markdown: `doc-${i + 1}-dup`,
                    ial: `{: id="${makeId(1000 + i * 2 + 1)}" custom-lvct-profile="1"}`,
                },
            ];
        }
        return [primary];
    }).sort((a, b) => a.id.localeCompare(b.id));

    const seenSql: string[] = [];
    setKernelTransport({
        async post(endpoint: string, body?: unknown) {
            if (endpoint !== "/api/query/sql") return { code: 0, msg: "", data: null };
            const stmt = String((body as { stmt?: string })?.stmt ?? "");
            seenSql.push(stmt);
            const inMatch = stmt.match(/root_id IN \(([^)]+)\)/);
            const allowed = inMatch
                ? new Set(inMatch[1].split(",").map((s) => s.trim().replace(/^'|'$/g, "")))
                : new Set<string>();
            const afterMatch = stmt.match(/AND id > '([^']+)'/);
            const afterId = afterMatch?.[1] ?? "";
            const limitMatch = stmt.match(/LIMIT\s+(\d+)/i);
            const cap = limitMatch ? Number(limitMatch[1]) : 64;
            const filtered = blocks.filter((b) =>
                allowed.has(b.root_id)
                && b.ial.includes('custom-lvct-profile="')
                && (!afterId || b.id > afterId),
            );
            return { code: 0, msg: "", data: filtered.slice(0, cap).map(({ id, root_id, markdown }) => ({ id, root_id, markdown })) };
        },
    });
    t.after(() => setKernelTransport(null));

    const result = await readMarkedBlocksByRoots(docs, "custom-lvct-profile");
    assert.equal(Object.keys(result).length, 200, "200 篇文档必须全部回读（不得在第 64 行截断）");
    assert.equal(result[docs[0]], "doc-1", "同一文档多块时保留 id 最小的首块");
    assert.equal(result[docs[64]], "doc-65");
    assert.equal(result[docs[199]], "doc-200");
    assert.ok(seenSql.length > 0 && seenSql.every((s) => /\bLIMIT\s+\d+/i.test(s)), "每条 SQL 必须带显式 LIMIT");
});

test("B3 findDuplicateMarkedAttrs：单文档超过 64 个 custom-lvct-* 标记块时仍检出尾部重复块", async (t) => {
    const rootId = makeId(1);
    const rows = Array.from({ length: 80 }, (_, i) => ({
        id: makeId(2000 + i),
        ial: i === 70 || i === 75
            ? `{: id="${makeId(2000 + i)}" custom-lvct-projects="1"}`
            : `{: id="${makeId(2000 + i)}" custom-lvct-note="${i}"}`,
    }));

    const seenSql: string[] = [];
    setKernelTransport({
        async post(endpoint: string, body?: unknown) {
            if (endpoint === "/api/sqlite/flushTransaction") return { code: 0, msg: "", data: null };
            if (endpoint !== "/api/query/sql") return { code: 0, msg: "", data: null };
            const stmt = String((body as { stmt?: string })?.stmt ?? "");
            seenSql.push(stmt);
            if (stmt.includes("AND type = 'd'")) return { code: 0, msg: "", data: [{ id: rootId }] };
            const afterMatch = stmt.match(/AND id > '([^']+)'/);
            const afterId = afterMatch?.[1] ?? "";
            const limitMatch = stmt.match(/LIMIT\s+(\d+)/i);
            const cap = limitMatch ? Number(limitMatch[1]) : 64;
            const filtered = rows.filter((r) => !afterId || r.id > afterId);
            return { code: 0, msg: "", data: filtered.slice(0, cap) };
        },
    });
    t.after(() => setKernelTransport(null));

    const dupes = await findDuplicateMarkedAttrs(rootId, ["custom-lvct-projects"]);
    assert.deepEqual(dupes, [{ attrName: "custom-lvct-projects", blockIds: [makeId(2070), makeId(2075)] }]);
    assert.ok(seenSql.every((s) => /\bLIMIT\s+\d+/i.test(s)));
});

test("B3 findOutgoingLinkRoots：超过 64 条去重出链时完整分页回读", async (t) => {
    const rootId = makeId(1);
    const linkedDocs = Array.from({ length: 130 }, (_, i) => makeId(3000 + i));

    const seenSql: string[] = [];
    setKernelTransport({
        async post(endpoint: string, body?: unknown) {
            if (endpoint !== "/api/query/sql") return { code: 0, msg: "", data: null };
            const stmt = String((body as { stmt?: string })?.stmt ?? "");
            seenSql.push(stmt);
            const afterMatch = stmt.match(/def_block_root_id > '([^']+)'/);
            const afterId = afterMatch?.[1] ?? "";
            const limitMatch = stmt.match(/LIMIT\s+(\d+)/i);
            const cap = limitMatch ? Number(limitMatch[1]) : 64;
            const filtered = linkedDocs.filter((id) => !afterId || id > afterId);
            return { code: 0, msg: "", data: filtered.slice(0, cap).map((docId) => ({ docId })) };
        },
    });
    t.after(() => setKernelTransport(null));

    const out = await findOutgoingLinkRoots(rootId);
    assert.equal(out.length, 130);
    assert.equal(out[0], linkedDocs[0]);
    assert.equal(out[129], linkedDocs[129]);
    assert.ok(seenSql.every((s) => /\bLIMIT\s+\d+/i.test(s)));
});
