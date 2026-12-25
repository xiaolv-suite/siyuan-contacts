/**
 * 浏览器/思源宿主专用 SDK 适配器。
 *
 * 仅本模块静态 import "siyuan"；纯传输层 `client.ts` 通过动态 import 按需加载，
 * 使 Node / Goja 等无 `siyuan` 运行时的无头环境（MCP 只读路径）仍可直接 import
 * 领域与传输层，并用 `createHttpKernelTransport` / `setKernelTransport` 注入传输。
 */
import * as siyuanSdk from "siyuan";
import { KernelTransportError } from "./kernel-contract";

interface KernelTransport {
    post(route: string, body: Record<string, unknown>, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<unknown>;
}

const handleSdkResponse = (response: unknown): unknown => response;

export function createSiYuanSdkTransport(): KernelTransport {
    return {
        post(route, body) {
            return new Promise<unknown>((resolve, reject) => {
                const handleResponse = (response: unknown) => resolve(handleSdkResponse(response));
                const handleFailure = (response: unknown) => {
                    if (typeof response === "object" && response !== null &&
                        ("code" in response || "msg" in response || "data" in response)) {
                        handleResponse(response);
                        return;
                    }
                    reject(new KernelTransportError(route, response));
                };

                try {
                    // 关键优化：严禁对 AI 类长请求调用 fetchSyncPost，杜绝全屏 Requesting... 遮罩与假死；统一使用无遮罩的异步 fetchPost
                    const isAi = route.startsWith("/api/ai/") || route.includes("/ai/chat");

                    const isRealHost = typeof window !== "undefined"
                        && Boolean((window as unknown as { siyuan?: { ws?: unknown } }).siyuan?.ws)
                        && typeof siyuanSdk.fetchSyncPost === "function";
                    if (isRealHost && !isAi) {
                        (siyuanSdk.fetchSyncPost as (
                            url: string,
                            data?: unknown,
                            headers?: unknown,
                            showMsg?: boolean,
                        ) => Promise<unknown>)(route, body, undefined, false).then(handleResponse, handleFailure);
                    } else {
                        siyuanSdk.fetchPost(
                            route,
                            body,
                            handleResponse,
                            undefined,
                            handleFailure,
                        );
                    }
                } catch (error) {
                    reject(new KernelTransportError(route, error));
                }
            });
        },
    };
}
