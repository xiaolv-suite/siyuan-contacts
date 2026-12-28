/**
 * 内核受控写入传输层（lv_contacts_write）：只允许一个固定写端点。
 *
 * 约束：零 DOM / Node / Svelte / siyuan 运行时导入；只使用注入的 api.client.fetch；
 * 端点固定为 `POST /api/av/setAttributeViewBlockAttr`，不接受任意 URL / 任意 body；
 * 其余读取（设置、笔记本、AV 渲染、SQL 归属核实）全部复用 createKernelReadonlyTransport。
 */
import type { KernelReadonlyApiLike } from "./kernel-readonly";

export class KernelWriteError extends Error {
    readonly code: "WRITE_FAILED" | "WRITE_UNKNOWN";
    constructor(code: "WRITE_FAILED" | "WRITE_UNKNOWN", message: string) {
        super(message);
        this.name = "KernelWriteError";
        this.code = code;
    }
}

export interface KernelWriteTransport {
    /** 固定端点写 AV 单元格；成功时返回内核 data（可能为 null）。 */
    setCellValue(
        avId: string,
        keyId: string,
        itemId: string,
        value: Record<string, unknown>,
    ): Promise<unknown>;
}

const SAFE_ID_RE = /^\d{14}-[0-9a-z]{7}$/;

export function createKernelWriteTransport(api: KernelReadonlyApiLike): KernelWriteTransport {
    return {
        async setCellValue(avId, keyId, itemId, value) {
            if (!SAFE_ID_RE.test(avId) || !SAFE_ID_RE.test(keyId) || !SAFE_ID_RE.test(itemId)) {
                throw new KernelWriteError("WRITE_FAILED", "写端点参数非法，未发送请求");
            }
            let response: { ok: boolean; status: number; text(): Promise<string> };
            try {
                response = await api.client.fetch("/api/av/setAttributeViewBlockAttr", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ avID: avId, keyID: keyId, itemID: itemId, value }),
                });
            } catch {
                throw new KernelWriteError("WRITE_UNKNOWN", "写端点请求结果未知");
            }
            let text = "";
            try {
                text = await response.text();
            } catch {
                throw new KernelWriteError("WRITE_UNKNOWN", "写端点响应读取失败，结果未知");
            }
            if (!response.ok) {
                throw new KernelWriteError("WRITE_UNKNOWN", `写端点 HTTP ${response.status}`);
            }
            let payload: unknown = null;
            try {
                payload = text ? JSON.parse(text) : null;
            } catch {
                throw new KernelWriteError("WRITE_UNKNOWN", "写端点返回非 JSON 响应");
            }
            if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
                throw new KernelWriteError("WRITE_UNKNOWN", "写端点响应结构异常");
            }
            const record = payload as Record<string, unknown>;
            if (record.code !== 0) {
                const message = typeof record.msg === "string" ? record.msg.slice(0, 120) : "内核拒绝写入";
                throw new KernelWriteError("WRITE_FAILED", `写端点拒绝：${message}`);
            }
            return record.data;
        },
    };
}

export type { KernelReadonlyApiLike };
