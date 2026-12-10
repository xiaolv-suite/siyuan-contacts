/**
 * 文档搜索的纯 SQL 构造（无 IO；node --test 可直测）。
 * 只生成 SELECT，调用方不得把结果用于写入。
 */
import { escapeSqlString } from "./format.ts";

export const DOCUMENT_SEARCH_LIMIT_MAX = 30;
export const DOCUMENT_SEARCH_LIMIT_DEFAULT = 12;

/** LIKE 关键字转义：先转义单引号，再转义反斜杠/%/_（SQL 使用 ESCAPE '\\'）。 */
export function escapeSqlLike(value: string): string {
    return escapeSqlString(value)
        .replace(/\\/g, "\\\\")
        .replace(/%/g, "\\%")
        .replace(/_/g, "\\_");
}

/** 构造只读文档搜索 SQL；空关键字返回 null，limit 钳制 1..30。 */
export function buildDocumentSearchSql(
    keyword: string,
    limit: number = DOCUMENT_SEARCH_LIMIT_DEFAULT,
): { sql: string; limit: number } | null {
    const query = String(keyword ?? "").trim();
    if (!query) return null;
    const safeLimit = Math.max(
        1,
        Math.min(DOCUMENT_SEARCH_LIMIT_MAX, Number.isSafeInteger(limit) ? limit : DOCUMENT_SEARCH_LIMIT_DEFAULT),
    );
    const like = `%${escapeSqlLike(query)}%`;
    return {
        sql: `SELECT id, content, hpath FROM blocks WHERE type='d' AND (content LIKE '${like}' ESCAPE '\\' OR hpath LIKE '${like}' ESCAPE '\\') ORDER BY updated DESC LIMIT ${safeLimit}`,
        limit: safeLimit,
    };
}
