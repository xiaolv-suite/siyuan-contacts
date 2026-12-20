/**
 * 整篇文档识别（CT-04）的文本提取服务：
 * 由调用方注入内核导出函数（生产为 api/blocks.fetchDocMarkdown → /api/export/exportMdContent），
 * 一次性异步导出文档内容，不再 cloneNode(true) + innerText 同步遍历视图树，因此大文档不会冻结主线程；
 * 支持 AbortSignal 取消，导出结果再做轻量 Markdown 去壳后交给现有识别流程。
 */
import { markdownToRecognizeText } from "../domain/quick-fill";

export interface RecognizeTextExtractionResult {
    text: string;
    cancelled: boolean;
}

export type FetchDocMarkdownLike = (
    docId: string,
    options?: { signal?: AbortSignal },
) => Promise<{ hPath?: string; content: string }>;

export interface ExtractRecognizeTextOptions {
    signal?: AbortSignal;
}

/**
 * 提取整篇文档用于「识别资料」的纯文本。
 * - 取消（signal 已中止或等待期间中止）返回 { text: "", cancelled: true }，调用方不得继续打开识别弹窗；
 * - 失败时原样抛出，由调用方提示，不产生任何写入。
 */
export async function extractRecognizeTextFromDoc(
    docId: string,
    fetchMarkdown: FetchDocMarkdownLike,
    options: ExtractRecognizeTextOptions = {},
): Promise<RecognizeTextExtractionResult> {
    if (options.signal?.aborted) return { text: "", cancelled: true };
    const exported = await fetchMarkdown(docId, options.signal ? { signal: options.signal } : undefined);
    if (options.signal?.aborted) return { text: "", cancelled: true };
    return { text: markdownToRecognizeText(exported?.content ?? ""), cancelled: false };
}
