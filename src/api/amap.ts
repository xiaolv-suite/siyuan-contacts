/**
 * 高德 Web 服务地址检索（inputtips）的唯一网络出口。
 *
 * 隐私与安全约束：
 * - 只在用户明确开启并配置 Key 后调用；调用方必须先判断 `canUseAmapSearch`；
 * - 请求只含地址关键词、可选城市与 Key，绝不携带姓名/电话/公司/备注；
 * - 任何错误消息都不包含 Key 与完整 URL，避免密钥进入日志或 UI 报错。
 */
import {
    buildAmapInputTipsUrl,
    canUseAmapSearch,
    parseAmapInputTips,
    type AmapTipHit,
} from "../domain/amap-search.ts";
import { normalizeAmapAddressKeyword } from "../domain/amap-uri.ts";

const AMAP_REQUEST_TIMEOUT_MS = 8000;

export interface AmapInputTipsOptions {
    key: string;
    city?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
}

/** 统一的安全错误：不携带响应正文、请求 URL 或 Key。 */
export class AmapSearchError extends Error {
    constructor(message = "高德地址搜索暂时不可用，请稍后重试或继续手填") {
        super(message);
        this.name = "AmapSearchError";
    }
}

export async function searchAmapAddressTips(
    keyword: string,
    options: AmapInputTipsOptions,
): Promise<AmapTipHit[]> {
    const query = normalizeAmapAddressKeyword(keyword);
    if (!query || !canUseAmapSearch(true, options.key)) return [];

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? AMAP_REQUEST_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    try {
        const response = await fetch(buildAmapInputTipsUrl({ keyword: query, key: options.key, city: options.city }), {
            method: "GET",
            headers: { Accept: "application/json" },
            signal: controller.signal,
        });
        if (!response.ok) throw new AmapSearchError();
        const payload: unknown = await response.json();
        return parseAmapInputTips(payload);
    } catch (error) {
        if (error instanceof AmapSearchError) throw error;
        // AbortError/网络/CORS/JSON 解析统一降级，绝不回传底层 URL 或 Key。
        throw new AmapSearchError();
    } finally {
        clearTimeout(timeout);
        options.signal?.removeEventListener("abort", onAbort);
    }
}
