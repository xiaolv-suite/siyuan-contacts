import { assertKernelRecord, decodeInsertBlockData, kernelPost, KernelProtocolError, newNodeId, querySql } from "./client";
import { setBlockAttrs, updateTaskListItemMarker } from "./blocks";
import { buildTaskMarkdown, parseTaskMarkdown } from "../domain/followup-doc";
import type { DocTaskBlock } from "../domain/followup-doc";
import type { FollowUpItem } from "../domain/followups";

const NODE_ID = /^\d{14}-[0-9a-z]{7}$/;
const PAGE_SIZE = 200;

function assertNodeId(value: string): void {
    if (!NODE_ID.test(value)) throw new Error("任务目标不是合法的思源 ID");
}

export class FollowUpDocumentMissingError extends Error {}
export class FollowUpTaskBlockMissingError extends Error {}

export async function readFollowUpTaskBlocks(rootId: string): Promise<DocTaskBlock[]> {
    assertNodeId(rootId);
    await kernelPost("/api/sqlite/flushTransaction");
    const roots = await querySql<unknown>(`SELECT id FROM blocks WHERE id = '${rootId}' AND type = 'd' LIMIT 1`);
    if (roots.length === 0) throw new FollowUpDocumentMissingError("人物文档不可达，任务状态尚未核实");
    if (assertKernelRecord("/api/query/sql", roots[0]).id !== rootId) {
        throw new KernelProtocolError("/api/query/sql", "人物文档查询返回错误 ID");
    }
    const blocks: DocTaskBlock[] = [];
    let cursor = "";
    while (true) {
        const after = cursor ? ` AND id > '${cursor}'` : "";
        const rows = await querySql<unknown>(
            `SELECT id, ial, markdown FROM blocks WHERE root_id = '${rootId}' AND type = 'i' AND subtype = 't' AND ial LIKE '%custom-lvct-followup="%'${after} ORDER BY id LIMIT ${PAGE_SIZE}`,
        );
        for (const raw of rows) {
            const row = assertKernelRecord("/api/query/sql", raw);
            const match = typeof row.ial === "string" ? row.ial.match(/(?:^|\s)custom-lvct-followup="([^"]+)"/) : null;
            if (typeof row.id !== "string" || !NODE_ID.test(row.id) || row.id <= cursor || typeof row.markdown !== "string" || !match) {
                throw new KernelProtocolError("/api/query/sql", "任务扫描返回损坏行或分页游标未前进");
            }
            blocks.push({ blockId: row.id, followUpId: match[1], markdown: row.markdown });
            cursor = row.id;
        }
        if (rows.length < PAGE_SIZE) return blocks;
    }
}

function escapeHtml(value: string): string {
    return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function taskItemDom(item: FollowUpItem, blockId: string): string {
    const done = item.status === "done";
    const title = parseTaskMarkdown(buildTaskMarkdown(item.title, item.dueDate, done)).title;
    return `<div data-node-id="${blockId}" data-type="NodeListItem" data-subtype="t" data-marker="*" data-task="${done ? "x" : " "}" class="li" custom-lvct-followup="${escapeHtml(item.id)}" custom-status="${done ? "done" : "todo"}" custom-priority="medium" custom-completion-time="${item.dueDate}"><div class="protyle-action protyle-action--task"><svg><use xlink:href="#${done ? "iconCheck" : "iconUncheck"}"></use></svg></div><div data-node-id="${newNodeId()}" data-type="NodeParagraph" class="p"><div contenteditable="true">${escapeHtml(title)} 📅${item.dueDate}</div></div></div>`;
}

export async function writeFollowUpTask(rootId: string, item: FollowUpItem, blockId: string, insert: boolean): Promise<void> {
    assertNodeId(rootId);
    assertNodeId(blockId);
    if (insert) {
        const task = taskItemDom(item, blockId);
        await kernelPost("/api/block/insertBlock", {
            parentID: rootId, dataType: "dom",
            data: `<div data-node-id="${newNodeId()}" data-type="NodeList" data-subtype="t" class="list">${task}</div>`,
        }, { decode: (data) => decodeInsertBlockData("/api/block/insertBlock", data) });
        return;
    }

    // 增量更新已有任务块：严禁整块重放 DOM 覆盖用户在任务管理器中手改的子块/备注/优先级，
    // 仅在明确核实的安全结构上更新首行标题日期段落（仅当内容变化时）、完成态 marker 与本插件管理的属性；
    // 任何 SQL 读取故障、空结果或未识别子块结构一律 fail-closed 抛错，保证 0 写请求。
    const done = item.status === "done";
    const expectedTitle = parseTaskMarkdown(buildTaskMarkdown(item.title, item.dueDate, done)).title;
    const expectedParagraph = `${expectedTitle} 📅${item.dueDate}`;
    const existingRows = await querySql<unknown>(
        `SELECT id, markdown FROM blocks WHERE id = '${blockId}' AND type = 'i' LIMIT 1`,
    );
    if (existingRows.length === 0) {
        throw new FollowUpTaskBlockMissingError(`跟进任务块 ${blockId} 不存在或非列表项，已取消增量写入`);
    }
    if (existingRows.length !== 1) {
        throw new KernelProtocolError("/api/query/sql", "跟进任务块查询返回多行，身份不唯一，已取消写入");
    }
    const existingRow = assertKernelRecord("/api/query/sql", existingRows[0]);
    if (existingRow.id !== blockId || typeof existingRow.markdown !== "string") {
        throw new KernelProtocolError("/api/query/sql", "跟进任务块查询返回异常形状，已取消写入");
    }
    const firstLineMarkdown = existingRow.markdown.split(/\r?\n/)[0] ?? "";
    if (!/^[-*] \[[ xX-]\] /.test(firstLineMarkdown)) {
        throw new KernelProtocolError("/api/query/sql", "跟进任务块首行结构未识别，已取消写入");
    }
    const parsedExisting = parseTaskMarkdown(firstLineMarkdown);
    const contentMatches = parsedExisting.title === expectedTitle && parsedExisting.dueDate === item.dueDate;

    if (!contentMatches) {
        const childRows = await querySql<unknown>(
            `SELECT id, type FROM blocks WHERE parent_id = '${blockId}' ORDER BY sort, id LIMIT 1`,
        );
        if (childRows.length === 0) {
            throw new KernelProtocolError("/api/query/sql", "跟进任务块缺失子块结构（无首段落），已取消写入");
        }
        const firstChild = assertKernelRecord("/api/query/sql", childRows[0]);
        if (firstChild.type !== "p" || typeof firstChild.id !== "string" || !NODE_ID.test(firstChild.id) || firstChild.id === blockId) {
            throw new KernelProtocolError("/api/query/sql", "跟进任务块首子块非有效段落结构，已取消写入");
        }
        await kernelPost("/api/block/updateBlock", {
            id: firstChild.id,
            dataType: "markdown",
            data: expectedParagraph,
        });
    }

    if (parsedExisting.done !== done) {
        await updateTaskListItemMarker(blockId, done ? "x" : " ");
    }
    await setBlockAttrs(blockId, {
        "custom-lvct-followup": item.id,
        "custom-status": done ? "done" : "todo",
    });
}
