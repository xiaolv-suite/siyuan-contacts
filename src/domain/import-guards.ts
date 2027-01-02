/**
 * 导入链路资源上限与 Markdown 净化（T-P0-12，对齐思源 v3.9.2-beta.1 安全公告）。
 * 纯函数，零外部依赖（严格遵守 domain/ 架构约束）。
 */
export const IMPORT_JSON_MAX_CHARS = 8 * 1024 * 1024;
export const IMPORT_JSON_MAX_DEPTH = 32;
export const IMPORT_CSV_MAX_CHARS = IMPORT_JSON_MAX_CHARS;
export const IMPORT_CSV_MAX_ROWS = 50000;
export const IMPORT_CSV_MAX_COLUMNS = 256;
export const IMPORT_CSV_MAX_FIELD_CHARS = 32768;
export const IMPORT_VCARD_MAX_CHARS = IMPORT_JSON_MAX_CHARS;
export const IMPORT_VCARD_MAX_CARDS = 5000;
export const IMPORT_LIMIT_MSG = "超限";

export function assertImportTextSize(text: string, maxChars: number): void {
    if (text.length > maxChars) throw new Error(IMPORT_LIMIT_MSG);
}

const STRINGS = /"(?:\\.|[^"\\])*"/g;
const DEEP = /(\{[^{}]*){33}|(\[[^\[\]]*){33}/;

/** JSON 文本是否在体积与嵌套深度安全上限内（忽略字符串字面量）。 */
export function importJsonSafe(text: string): boolean {
    return text.length <= IMPORT_JSON_MAX_CHARS && !DEEP.test(text.replace(STRINGS, ""));
}
/** 带体积与深度上限的 JSON 解析。 */
export function parseGuardedJson(text: string): unknown {
    if (!importJsonSafe(text)) throw new Error(IMPORT_LIMIT_MSG);
    return JSON.parse(text);
}

/** 导入文本写回 Markdown 前净化：转义内联 HTML 起始并打断查询嵌入。 */
export function neutralizeImportedMarkdown(value: unknown): string {
    return `${value ?? ""}`.replace(/[<{}]/g, (c) => c === "<" ? "&lt;" : c + "\u200B");
}

