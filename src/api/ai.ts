/**
 * 思源内置 AI（设置-人工智能中由用户配置模型与密钥）。
 * 插件不持有任何密钥；笔记内容仅在用户显式触发分析时发送。
 *
 * 端点跨版本：3.9.0 起为 `/api/ai/chat`，3.8.x 为 `/api/ai/chatGPT`（3.9.0 已删除旧路由）。
 * 两个端点请求/响应同构（`{msg}` → 字符串），因此先打新端点，仅在「端点不存在」时回退旧端点；
 * 权限、超时、未配置等业务失败不回退，避免把真实错误改写成第二条请求。
 */
import { decodeString, kernelPost, KernelError } from "./client";
import { AI_KERNEL_ENDPOINT, AI_KERNEL_LEGACY_ENDPOINT, AiExtractionError } from "../domain/ai-preflight";
import type { AiPreflight } from "../domain/ai-preflight";
import { assertLvAiChannelAllowed, resolveLvAiDestinationLabel } from "../libs/lv-ai-gate";

function isMissingEndpointError(error: unknown): boolean {
    if (!(error instanceof KernelError)) return false;
    if (error.code === -404 || error.code === 404) return true;
    return /\b-?404\b|not found|返回异常响应|非 JSON|unexpected token|json parse/i.test(error.message);
}

export function describeContactsAiDestination(endpoint: string = AI_KERNEL_ENDPOINT) {
    return resolveLvAiDestinationLabel({ channel: "siyuan", endpoint, url: endpoint });
}

/** 调用思源内置 AI 对话，返回回复文本。未配置/失败时内核返回错误文本，由调用方判定 */
export async function aiChat(
    preflight: AiPreflight,
    confirmed: boolean,
    options: { signal?: AbortSignal; timeoutMs?: number; usesSharedKey?: boolean; expectedOrigin?: string } = {},
): Promise<string> {
    if (!confirmed || preflight.endpoint !== AI_KERNEL_ENDPOINT) throw new AiExtractionError("confirmation_required");
    let lastError: unknown;
    for (const endpoint of [AI_KERNEL_ENDPOINT, AI_KERNEL_LEGACY_ENDPOINT] as const) {
        assertLvAiChannelAllowed({
            source: "siyuan-contacts",
            pluginId: "siyuan-contacts",
            channel: "siyuan",
            endpoint,
            url: endpoint,
            usesSharedKey: options.usesSharedKey,
            expectedOrigin: options.expectedOrigin,
        });
        try {
            return await kernelPost(endpoint, { msg: preflight.msg }, {
                ...options,
                decode: (data) => decodeString(endpoint, data),
            });
        } catch (error) {
            lastError = error;
            if (!isMissingEndpointError(error)) throw error;
        }
    }
    throw lastError;
}
