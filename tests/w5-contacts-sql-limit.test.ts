/**
 * O6 SQL 有界读取回归：覆盖 2027.1.0 行级 no-LIMIT 清零涉及的 13 处 SQL 站点。
 * 假内核严格遵守 LIMIT（等同默认 64 行截断），验证分片 ≤64、显式 LIMIT 与完整回读。
 */
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "siyuan") return { shortCircuit: true, url: "virtual:o6-siyuan" };
        if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
            for (const candidate of [`${specifier}.ts`, specifier]) {
                const resolved = new URL(candidate, context.parentURL);
                if (existsSync(fileURLToPath(resolved))) return nextResolve(resolved.href, context);
            }
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url === "virtual:o6-siyuan") {
            return {
                shortCircuit: true,
                format: "module",
                source: "export function fetchPost(){}; export function fetchSyncPost(){return Promise.resolve({code:0,data:null});}; export function getFrontend(){return 'desktop';};",
            };
        }
        if (url.startsWith("file:") && url.endsWith(".ts")) {
            return {
                shortCircuit: true,
                format: "module",
                source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
                    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
                }).outputText,
            };
        }
        return nextLoad(url, context);
    },
});

const {
    assertBlocksWritableForWrite,
    kernelPost,
    moveDocs,
    setKernelTransport,
} = await import("../src/api/client.ts");
const { findAvBlocksInDoc } = await import("../src/api/av.ts");
const { findFollowUpTaskBlocks, loadBlockAncestorIndex } = await import("../src/api/blocks.ts");
const { readOrganizationDocuments } = await import("../src/api/organization.ts");
const { writeFollowUpTask } = await import("../src/api/followup-tasks.ts");
const { enrichContactAvatars } = await import("../src/services/contacts.ts");
const { enrichContactLocationsAndChannels } = await import("../src/services/roster.ts");
const { scanImportCandidates } = await import("../src/services/import-scan.ts");
const { emptyDraft } = await import("../src/domain/person.ts");
import type { ContactSummary } from "../src/domain/person.ts";
import type { ContactsSettings } from "../src/domain/model.ts";

const makeId = (n: number): string => `202612011200${String(Math.floor(n / 100)).padStart(2, "0")}-${String(n).padStart(7, "0")}`;
const ok = (data: unknown) => ({ code: 0, msg: "", data });
const NORMAL = "20261201120099-nb00001";

function stmtLimit(stmt: string): number | undefined {
    const match = stmt.match(/\bLIMIT\s+(\d+)/i);
    return match ? Number(match[1]) : undefined;
}

function inIds(stmt: string, column: string): string[] {
    const match = stmt.match(new RegExp(`\\b${column}\\s+IN\\s+\\(([^)]+)\\)`));
    if (!match) return [];
    return match[1].split(",").map((part) => part.trim().replace(/^'|'$/g, ""));
}

function installSqlTransport(t: TestContext, handler: (stmt: string, endpoint: string, body: Record<string, unknown>) => unknown): string[] {
    const statements: string[] = [];
    setKernelTransport({
        async post(endpoint, body) {
            const record = (body ?? {}) as Record<string, unknown>;
            const stmt = String(record.stmt ?? "");
            if (endpoint === "/api/query/sql") statements.push(stmt);
            return handler(stmt, endpoint, record);
        },
    });
    t.after(() => setKernelTransport(null));
    return statements;
}

function assertSqlLimited(statements: string[], expectedChunks: number[]): void {
    assert.equal(statements.length, expectedChunks.length, `应发出 ${expectedChunks.length} 条切片 SQL`);
    for (const stmt of statements) {
        assert.ok((stmtLimit(stmt) ?? 0) > 0, `SQL 必须带显式 LIMIT：${stmt}`);
        for (const ids of [inIds(stmt, "id"), inIds(stmt, "root_id")]) {
            assert.ok(ids.length <= 64, `IN 列表不得超过 64：${ids.length}`);
        }
    }
    const sizes = statements.map((stmt) => {
        const idList = inIds(stmt, "id");
        return idList.length || inIds(stmt, "root_id").length;
    });
    assert.deepEqual(sizes, expectedChunks);
}

function installSiYuanWindow(t: TestContext): void {
    const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
    const previous = (globalThis as unknown as { window?: unknown }).window;
    (globalThis as unknown as { window: unknown }).window = {
        siyuan: { config: { system: { kernelVersion: "3.9.0" } } },
    };
    t.after(() => {
        if (hadWindow) (globalThis as unknown as { window?: unknown }).window = previous;
        else delete (globalThis as unknown as { window?: unknown }).window;
    });
}

test("O6 AV 块扫描：findAvBlocksInDoc 按 id keyset 分页回读，超过 64 行不截断", async (t) => {
    const docId = makeId(1);
    const rows = Array.from({ length: 130 }, (_, i) => ({
        id: makeId(1000 + i),
        parent_id: docId,
        markdown: `<div data-type="NodeAttributeView" data-av-id="${makeId(5000 + i)}"></div>`,
    }));
    const statements = installSqlTransport(t, (stmt, endpoint) => {
        if (endpoint !== "/api/query/sql") return ok(null);
        const afterId = /AND id > '([^']+)'/.exec(stmt)?.[1] ?? "";
        const cap = stmtLimit(stmt) ?? 64;
        const filtered = rows
            .filter((row) => row.parent_id === docId && (!afterId || row.id > afterId))
            .sort((a, b) => a.id.localeCompare(b.id));
        return ok(filtered.slice(0, cap).map(({ id, parent_id, markdown }) => ({ id, parent_id, markdown })));
    });

    const refs = await findAvBlocksInDoc(docId);
    assert.equal(refs.length, 130);
    assert.equal(refs[0].dbBlockId, makeId(1000));
    assert.equal(refs[129].dbBlockId, makeId(1129));
    assert.equal(refs[129].avId, makeId(5129));
    assert.ok(statements.length >= 3);
    for (const stmt of statements) {
        assert.match(stmt, /\bORDER BY id\b/i);
        assert.equal(stmtLimit(stmt), 64);
    }
});

test("O6 跟进任务扫描：findFollowUpTaskBlocks 超过 64 行仍完整分页回读", async (t) => {
    const rootId = makeId(1);
    const rows = Array.from({ length: 130 }, (_, i) => ({
        id: makeId(1200 + i),
        ial: `{: id="${makeId(1200 + i)}" custom-lvct-followup="fu-${i}"}`,
        markdown: `- [ ] 跟进 ${i} 📅2026-12-${String((i % 28) + 1).padStart(2, "0")}`,
    }));
    const statements = installSqlTransport(t, (stmt, endpoint) => {
        if (endpoint !== "/api/query/sql") return ok(null);
        const afterId = /AND id > '([^']+)'/.exec(stmt)?.[1] ?? "";
        const cap = stmtLimit(stmt) ?? 64;
        const filtered = rows.filter((row) => !afterId || row.id > afterId).sort((a, b) => a.id.localeCompare(b.id));
        return ok(filtered.slice(0, cap));
    });

    const result = await findFollowUpTaskBlocks(rootId);
    assert.equal(result.length, 130);
    assert.equal(result[0].followUpId, "fu-0");
    assert.equal(result[129].followUpId, "fu-129");
    assert.ok(statements.length >= 3);
    for (const stmt of statements) {
        assert.match(stmt, /\bORDER BY id\b/i);
        assert.equal(stmtLimit(stmt), 64);
    }
});

test("O6 祖先链读取：loadBlockAncestorIndex 对超过 64 个 frontier ID 分片并附 LIMIT", async (t) => {
    const rootDoc = makeId(900);
    const blockIds = Array.from({ length: 80 }, (_, i) => makeId(2000 + i));
    const statements = installSqlTransport(t, (stmt, endpoint) => {
        if (endpoint !== "/api/query/sql") return ok(null);
        const requested = inIds(stmt, "id");
        const cap = stmtLimit(stmt) ?? requested.length;
        return ok(requested.slice(0, cap).map((id) => ({ id, parent_id: id === rootDoc ? "" : rootDoc })));
    });

    const map = await loadBlockAncestorIndex(blockIds);
    for (const id of blockIds) assert.deepEqual(map[id], [rootDoc]);
    assertSqlLimited(statements, [64, 16, 1]);
    assert.deepEqual(statements.map(stmtLimit), [64, 16, 1]);
});

test("O6 跟进任务更新：首子块查询带 ORDER BY sort, id LIMIT 1", async (t) => {
    const rootId = makeId(8500);
    const blockId = makeId(8501);
    const childId = makeId(8502);
    let childQuery = "";
    const updates: Array<Record<string, unknown>> = [];
    setKernelTransport({
        async post(endpoint, body) {
            const record = (body ?? {}) as Record<string, unknown>;
            if (endpoint === "/api/query/sql") {
                const stmt = String(record.stmt ?? "");
                if (stmt.includes(`WHERE id = '${blockId}'`)) {
                    return ok([{ id: blockId, markdown: "- [x] 旧标题 📅2026-12-01" }]);
                }
                if (stmt.includes(`WHERE parent_id = '${blockId}'`)) {
                    childQuery = stmt;
                    const cap = stmtLimit(stmt) ?? 64;
                    return ok([{ id: childId, type: "p" }, { id: makeId(8503), type: "p" }].slice(0, cap));
                }
                return ok([]);
            }
            if (endpoint === "/api/block/updateBlock") updates.push(record);
            return ok(null);
        },
    });
    t.after(() => setKernelTransport(null));

    await writeFollowUpTask(rootId, {
        id: "fu-o6",
        personDocId: rootId,
        title: "新标题",
        dueDate: "2026-12-05",
        status: "todo",
        createdAt: 1,
        updatedAt: 2,
    } as never, blockId, false);

    assert.match(childQuery, /ORDER BY sort, id LIMIT 1$/);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].id, childId);
});

test("O6 组织文档回读：readOrganizationDocuments 超过 64 个文档 ID 分片并附 LIMIT", async (t) => {
    const docIds = Array.from({ length: 130 }, (_, i) => makeId(3000 + i));
    const byId = new Map(docIds.map((id, i) => [id, { id, content: `组织 ${i}`, hpath: `/组织 ${i}`, box: NORMAL }]));
    const statements = installSqlTransport(t, (stmt, endpoint) => {
        if (endpoint !== "/api/query/sql") return ok(null);
        const requested = inIds(stmt, "id");
        const cap = stmtLimit(stmt) ?? requested.length;
        return ok(requested.map((id) => byId.get(id)).filter(Boolean).slice(0, cap));
    });

    const rows = await readOrganizationDocuments(docIds);
    assert.equal(rows.length, 130);
    assertSqlLimited(statements, [64, 64, 2]);
    assert.deepEqual(statements.map(stmtLimit), [64, 64, 2]);
});

test("O6 写入准入：assertBlocksWritableForWrite 超过 64 个块 ID 分片核验", async (t) => {
    installSiYuanWindow(t);
    const blockIds = Array.from({ length: 130 }, (_, i) => makeId(4000 + i));
    const statements = installSqlTransport(t, (stmt, endpoint) => {
        if (endpoint === "/api/notebook/lsNotebooks") return ok({ notebooks: [{ id: NORMAL, name: "普通本", encrypted: false }] });
        if (endpoint !== "/api/query/sql") return ok(null);
        const requested = inIds(stmt, "id");
        const cap = stmtLimit(stmt) ?? requested.length;
        return ok(requested.slice(0, cap).map((id) => ({ id, box: NORMAL, type: "p" })));
    });

    await assertBlocksWritableForWrite(blockIds, "测试写入");
    assertSqlLimited(statements, [64, 64, 2]);
    assert.deepEqual(statements.map(stmtLimit), [64, 64, 2]);
});

test("O6 写入准入：moveDocs 超过 64 个来源且重复路径仍分片核验通过", async (t) => {
    installSiYuanWindow(t);
    const docIds = Array.from({ length: 130 }, (_, i) => makeId(4200 + i));
    const paths = docIds.map((id) => `/${id}.sy`);
    paths.push(paths[0]);
    const statements = installSqlTransport(t, (stmt, endpoint) => {
        if (endpoint === "/api/notebook/lsNotebooks") return ok({ notebooks: [{ id: NORMAL, name: "普通本", encrypted: false }] });
        if (endpoint === "/api/query/sql") {
            const requested = inIds(stmt, "id");
            const cap = stmtLimit(stmt) ?? requested.length;
            return ok(requested.slice(0, cap).map((id) => ({ id, box: NORMAL, type: "d" })));
        }
        if (endpoint === "/api/filetree/moveDocs") return ok(null);
        return ok(null);
    });

    await moveDocs(paths, NORMAL, "/");
    assertSqlLimited(statements, [64, 64, 2]);
    assert.deepEqual(statements.map(stmtLimit), [64, 64, 2]);
});

test("O6 写入准入：AV 载体查询带 ORDER BY id LIMIT 64 并以唯一载体放行", async (t) => {
    installSiYuanWindow(t);
    const HOST = makeId(4500);
    const DB = makeId(4501);
    const AV = makeId(4502);
    const carrierStatements: string[] = [];
    installSqlTransport(t, (stmt, endpoint) => {
        if (endpoint === "/api/notebook/lsNotebooks") return ok({ notebooks: [{ id: NORMAL, name: "普通本", encrypted: false }] });
        if (endpoint === "/api/query/sql") {
            if (stmt.includes("type = 'av'")) {
                carrierStatements.push(stmt);
                return ok([{ id: DB, box: NORMAL, type: "av", parent_id: HOST, markdown: `<div data-av-id="${AV}"></div>` }]);
            }
            if (stmt.includes(`id = '${HOST}'`)) return ok([{ id: HOST, box: NORMAL, type: "d" }]);
            return ok([]);
        }
        return ok(null);
    });

    await kernelPost("/api/av/addAttributeViewKey", {
        avID: AV,
        keyID: makeId(4503),
        keyName: "测试字段",
        keyType: "text",
        keyIcon: "",
        previousKeyID: "",
    });
    assert.equal(carrierStatements.length, 1);
    assert.match(carrierStatements[0], /\bORDER BY id LIMIT 64$/);
});

test("O6 头像装配：enrichContactAvatars 超过 64 位联系人分片回读并合并", async (t) => {
    const people: ContactSummary[] = Array.from({ length: 130 }, (_, i) => ({
        ...emptyDraft(),
        docId: makeId(6000 + i),
        itemId: `row-${i}`,
        name: `联系人 ${i}`,
        relatedItemIds: [],
    }));
    const indexById = new Map(people.map((person, i) => [person.docId, i]));
    const statements = installSqlTransport(t, (stmt, endpoint) => {
        if (endpoint !== "/api/query/sql") return ok(null);
        const requested = inIds(stmt, "id");
        const cap = stmtLimit(stmt) ?? requested.length;
        return ok(requested.slice(0, cap).map((id) => ({
            id,
            ial: `{: id="${id}" custom-lvct-avatar="assets/avatar-${indexById.get(id)}.png" }`,
        })));
    });

    const result = await enrichContactAvatars(people);
    assert.equal(result.length, 130);
    assert.equal(result[0].avatar, "assets/avatar-0.png");
    assert.equal(result[129].avatar, "assets/avatar-129.png");
    assertSqlLimited(statements, [64, 64, 2]);
    assert.deepEqual(statements.map(stmtLimit), [64, 64, 2]);
});

test("O6 名册投影：enrichContactLocationsAndChannels 超过 64 位联系人分片回读", async (t) => {
    const people: ContactSummary[] = Array.from({ length: 130 }, (_, i) => ({
        ...emptyDraft(),
        docId: makeId(7000 + i),
        itemId: `row-${i}`,
        name: `联系人 ${i}`,
        relatedItemIds: [],
    }));
    const indexById = new Map(people.map((person, i) => [person.docId, i]));
    const statements = installSqlTransport(t, (stmt, endpoint) => {
        if (endpoint !== "/api/query/sql") return ok(null);
        const requested = inIds(stmt, "id");
        const cap = stmtLimit(stmt) ?? requested.length;
        return ok(requested.slice(0, cap).map((id) => {
            const index = indexById.get(id) ?? 0;
            const channels = encodeURIComponent(JSON.stringify([{
                id: `c-${index}`,
                type: "wechat",
                label: "微信",
                value: `wx-${index}`,
            }]));
            return { id, ial: `{: id="${id}" custom-lvct-channels="${channels}" }` };
        }));
    });

    const result = await enrichContactLocationsAndChannels(people);
    assert.equal(result[0].channels?.[0]?.value, "wx-0");
    assert.equal(result[129].channels?.[0]?.value, "wx-129");
    assertSqlLimited(statements, [64, 64, 2]);
    assert.deepEqual(statements.map(stmtLimit), [64, 64, 2]);
});

test("O6 导入候选扫描：scanImportCandidates 未绑定文档超过 64 篇时组织标记分片回查", async (t) => {
    const NOTEBOOK = makeId(8800);
    const AV = makeId(8801);
    const DB = makeId(8802);
    const HOST = makeId(8803);
    const docs = Array.from({ length: 130 }, (_, i) => ({
        id: makeId(8000 + i),
        content: `导入文档 ${i}`,
        hpath: `/导入/导入文档 ${i}`,
    }));
    const orgIds = new Set([docs[1].id, docs[70].id, docs[129].id]);
    const orgStatements: string[] = [];
    installSqlTransport(t, (stmt, endpoint) => {
        if (endpoint === "/api/av/getAttributeViewItemIDsByBoundIDs") return ok({});
        if (endpoint !== "/api/query/sql") return ok(null);
        if (stmt.includes("custom-lvct-org=\"")) {
            orgStatements.push(stmt);
            const requested = inIds(stmt, "root_id");
            const cap = stmtLimit(stmt) ?? requested.length;
            return ok(requested.filter((id) => orgIds.has(id)).slice(0, cap).map((root_id) => ({ root_id })));
        }
        if (stmt.includes("type='d' AND box=")) {
            const cap = stmtLimit(stmt) ?? docs.length;
            return ok(docs.slice(0, cap).map(({ id, content, hpath }) => ({ id, content, hpath })));
        }
        return ok([]);
    });

    const settings = { notebookId: NOTEBOOK, avId: AV, dbBlockId: DB, hostDocId: HOST } as unknown as ContactsSettings;
    const snapshot = await scanImportCandidates(settings, NOTEBOOK, { folderPrefix: "/导入" });
    assert.equal(snapshot.state, "complete");
    assert.equal(snapshot.candidates.length, 127);
    assert.deepEqual(snapshot.candidates.map((candidate) => candidate.docId), docs
        .filter((doc) => !orgIds.has(doc.id))
        .map((doc) => doc.id));
    assertSqlLimited(orgStatements, [64, 64, 2]);
    assert.deepEqual(orgStatements.map(stmtLimit), [64, 64, 2]);
});
