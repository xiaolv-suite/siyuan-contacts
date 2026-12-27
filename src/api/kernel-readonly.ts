/**
 * 内核只读传输层（lv_contacts MCP）：全部 /api/* 调用集中于此文件。
 * 约束：零 DOM / Node / Svelte / siyuan 运行时导入；只允许注入的 api 对象。
 * 端点：/api/query/sql、/api/notebook/lsNotebooks、/api/av/renderAttributeView、
 * /api/av/getAttributeView 与 api.storage.get；全部只读。
 */

export interface KernelReadonlyStorageDataLike {
    text(): Promise<string>;
}

export interface KernelReadonlyStorageLike {
    get(relativePath: string): Promise<KernelReadonlyStorageDataLike>;
}

export interface KernelReadonlyFetchInit {
    method: string;
    headers: Record<string, string>;
    body: string;
}

export interface KernelReadonlyFetchResponseLike {
    ok: boolean;
    status: number;
    text(): Promise<string>;
}

export interface KernelReadonlyApiLike {
    storage: KernelReadonlyStorageLike;
    client: {
        fetch(path: string, init: KernelReadonlyFetchInit): Promise<KernelReadonlyFetchResponseLike>;
    };
}

export interface KernelReadonlyNotebook {
    id: string;
    name: string;
    closed: boolean;
    encrypted: boolean;
    unlocked: boolean;
    state: string;
}

export interface KernelReadonlyAvColumn {
    id: string;
    name: string;
    type: string;
}

export interface KernelReadonlyAvCell {
    value: Record<string, unknown>;
}

export interface KernelReadonlyAvRow {
    id: string;
    cells: KernelReadonlyAvCell[];
}

export interface KernelReadonlyAttributeView {
    columns: KernelReadonlyAvColumn[];
    rows: KernelReadonlyAvRow[];
}

export interface KernelReadonlyAttributeKey {
    id: string;
    name: string;
    type: string;
}

export interface KernelReadonlyTransport {
    storageJson(relativePath: string): Promise<unknown | null>;
    sqlRows(statement: string): Promise<Record<string, unknown>[]>;
    notebooks(): Promise<Map<string, KernelReadonlyNotebook>>;
    renderAttributeView(avId: string, dbBlockId: string): Promise<KernelReadonlyAttributeView>;
    attributeViewKeys(avId: string): Promise<KernelReadonlyAttributeKey[]>;
}

const MAX_PAGE_SIZE = 500;
const MAX_AV_PAGES = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function shortText(value: unknown, max: number): string {
    const text = typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
    const clean = text.replace(/\s+/g, " ").trim();
    return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function isMissingStorageError(error: unknown): boolean {
    const text = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
    return /ENOENT|no such file|not found|does not exist|cannot find|not exist|404|文件不存在|不存在/i.test(text);
}

function requireDataResponse(payload: unknown, route: string): unknown {
    if (!isRecord(payload)) throw new Error(`${route} 返回非对象响应`);
    if (payload.code !== 0) {
        const message = shortText(payload.msg ?? payload.message ?? "未知错误", 160);
        throw new Error(`${route} 返回错误（code=${String(payload.code)}）：${message}`);
    }
    return payload.data;
}

/** 轻量只读内核传输实现：不缓存、不写入，每次调用都重新读取实时状态。 */
export function createKernelReadonlyTransport(api: KernelReadonlyApiLike): KernelReadonlyTransport {
    async function post(route: string, body: Record<string, unknown>): Promise<unknown> {
        let response: KernelReadonlyFetchResponseLike;
        try {
            response = await api.client.fetch(route, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error ?? "");
            throw new Error(`${route} 请求失败：${shortText(message, 160)}`);
        }
        let text = "";
        try {
            text = await response.text();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error ?? "");
            throw new Error(`${route} 响应读取失败：${shortText(message, 120)}`);
        }
        if (!response.ok) {
            throw new Error(`${route} 请求失败（HTTP ${String(response.status)}）`);
        }
        let payload: unknown;
        try {
            payload = text ? JSON.parse(text) : null;
        } catch {
            throw new Error(`${route} 返回非 JSON 响应`);
        }
        return requireDataResponse(payload, route);
    }

    async function storageJson(relativePath: string): Promise<unknown | null> {
        const path = String(relativePath ?? "").trim();
        if (!path || path.startsWith("/") || path.includes("..") || path.includes("\\")) {
            throw new Error("存储路径必须是插件数据目录内的相对路径");
        }
        let text = "";
        try {
            const data = await api.storage.get(path);
            if (!data || typeof data.text !== "function") return null;
            text = await data.text();
        } catch (error) {
            if (isMissingStorageError(error)) return null;
            const message = error instanceof Error ? error.message : String(error ?? "");
            throw new Error(`存储读取失败 ${path}：${shortText(message, 120)}`);
        }
        if (!text || !text.trim()) return null;
        try {
            return JSON.parse(text);
        } catch {
            throw new Error(`存储文件不是合法 JSON：${path}`);
        }
    }

    async function sqlRows(statement: string): Promise<Record<string, unknown>[]> {
        const stmt = String(statement ?? "").trim();
        if (!/^SELECT\b/i.test(stmt)) throw new Error("只允许只读 SELECT 查询");
        if (stmt.includes(";")) throw new Error("只允许单条 SELECT 查询");
        if (stmt.includes("--") || stmt.includes("/*") || stmt.includes("*/") || stmt.includes("\0")) {
            throw new Error("只允许不含 SQL 注释或空字节的单条 SELECT 查询");
        }
        const data = await post("/api/query/sql", { stmt });
        if (!Array.isArray(data)) throw new Error("/api/query/sql 返回异常形状（非数组）");
        const rows: Record<string, unknown>[] = [];
        for (const item of data) {
            if (isRecord(item)) rows.push(item);
        }
        return rows;
    }

    async function notebooks(): Promise<Map<string, KernelReadonlyNotebook>> {
        const data = await post("/api/notebook/lsNotebooks", {});
        const list = Array.isArray(data)
            ? data
            : isRecord(data) && Array.isArray(data.notebooks)
              ? data.notebooks
              : null;
        if (!list) throw new Error("/api/notebook/lsNotebooks 返回异常形状");
        const out = new Map<string, KernelReadonlyNotebook>();
        for (const item of list) {
            if (!isRecord(item)) continue;
            const id = typeof item.id === "string" ? item.id.trim() : "";
            if (!id) continue;
            out.set(id, {
                id,
                name: typeof item.name === "string" ? item.name : "",
                closed: item.closed === true,
                encrypted: item.encrypted === true,
                unlocked: item.unlocked === true,
                state: typeof item.state === "string" ? item.state : "",
            });
        }
        return out;
    }

    async function attributeViewKeys(avId: string): Promise<KernelReadonlyAttributeKey[]> {
        const id = String(avId ?? "").trim();
        if (!id) throw new Error("avId 不能为空");
        const data = await post("/api/av/getAttributeView", { id });
        if (!isRecord(data) || !isRecord(data.av) || !Array.isArray(data.av.keyValues)) {
            throw new Error("/api/av/getAttributeView 返回异常形状");
        }
        const keys: KernelReadonlyAttributeKey[] = [];
        for (const entry of data.av.keyValues) {
            if (!isRecord(entry) || !isRecord(entry.key)) continue;
            const key = entry.key;
            if (typeof key.id !== "string" || typeof key.name !== "string" || typeof key.type !== "string") continue;
            keys.push({ id: key.id, name: key.name, type: key.type });
        }
        return keys;
    }

    async function renderAttributeView(avId: string, dbBlockId: string): Promise<KernelReadonlyAttributeView> {
        const id = String(avId ?? "").trim();
        const blockId = String(dbBlockId ?? "").trim();
        if (!id || !blockId) throw new Error("属性视图标识不能为空");
        const mergedRows = new Map<string, KernelReadonlyAvRow>();
        let columns: KernelReadonlyAvColumn[] = [];
        let declaredRowCount: number | undefined;
        let completed = false;
        for (let page = 1; page <= MAX_AV_PAGES; page++) {
            const data = await post("/api/av/renderAttributeView", {
                id,
                blockID: blockId,
                query: "",
                page,
                pageSize: MAX_PAGE_SIZE,
                createIfNotExist: false,
            });
            if (!isRecord(data) || !isRecord(data.view)) {
                throw new Error("/api/av/renderAttributeView 返回异常形状");
            }
            const view = data.view;
            if (!Array.isArray(view.columns) || !Array.isArray(view.rows)) {
                throw new Error("/api/av/renderAttributeView 返回异常形状（columns/rows 非数组）");
            }
            if (page === 1) {
                for (const column of view.columns) {
                    if (!isRecord(column) || typeof column.id !== "string" || typeof column.name !== "string" || typeof column.type !== "string") {
                        throw new Error("/api/av/renderAttributeView 列定义异常");
                    }
                    columns.push({ id: column.id, name: column.name, type: column.type });
                }
                if (typeof view.rowCount === "number" && Number.isFinite(view.rowCount) && view.rowCount >= 0) {
                    declaredRowCount = Math.floor(view.rowCount);
                }
            }
            const pageRows: KernelReadonlyAvRow[] = [];
            for (const rawRow of view.rows) {
                if (!isRecord(rawRow) || typeof rawRow.id !== "string" || !Array.isArray(rawRow.cells)) {
                    throw new Error("/api/av/renderAttributeView 行定义异常");
                }
                const cells: KernelReadonlyAvCell[] = [];
                for (const rawCell of rawRow.cells) {
                    if (!isRecord(rawCell) || !isRecord(rawCell.value)) continue;
                    cells.push({ value: rawCell.value });
                }
                pageRows.push({ id: rawRow.id, cells });
            }
            const before = mergedRows.size;
            for (const row of pageRows) {
                if (!mergedRows.has(row.id)) mergedRows.set(row.id, row);
            }
            if (pageRows.length === 0) {
                if (declaredRowCount !== undefined && mergedRows.size < declaredRowCount) {
                    throw new Error(`属性视图分页读取不完整（已读取 ${mergedRows.size}/${declaredRowCount} 行）`);
                }
                completed = true;
                break;
            }
            if (mergedRows.size === before) {
                if (declaredRowCount === undefined) {
                    completed = true;
                    break;
                }
                throw new Error(`属性视图分页读取未前进（第 ${page} 页未返回新行）`);
            }
            if (declaredRowCount !== undefined && mergedRows.size > declaredRowCount) {
                throw new Error(`属性视图分页读取超过声明总数（已读取 ${mergedRows.size}/${declaredRowCount} 行）`);
            }
            if (declaredRowCount !== undefined && mergedRows.size >= declaredRowCount) {
                completed = true;
                break;
            }
            if (declaredRowCount === undefined && pageRows.length < MAX_PAGE_SIZE) {
                completed = true;
                break;
            }
        }
        if (!completed) {
            throw new Error("属性视图分页读取超过安全页数或仍有满页未收齐");
        }
        return { columns, rows: Array.from(mergedRows.values()) };
    }

    return { storageJson, sqlRows, notebooks, renderAttributeView, attributeViewKeys };
}
