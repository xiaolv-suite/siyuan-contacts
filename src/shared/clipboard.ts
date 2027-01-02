import { safeCopyText } from "../libs/core/lv-window-bus";

/** A pending Clipboard API request outlives the component that started it. */
let copyPending = false;

type AnyRecord = Record<string, any>;

function resolveOwnerDocument(doc?: Document | null): Document | null {
    if (doc !== undefined) return doc ?? null;
    return typeof document !== "undefined" ? document : null;
}

/**
 * 业务统一复制入口：实际复制动作全部委托生态原语 safeCopyText（优先标准 API，非 HTTPS
 * 局域网/权限拒绝时降级 textarea + execCommand）；这里只补上人脉业务既有契约：
 * - 跨调用排他，挂起期间拒绝第二次复制；
 * - 标准 API 拒绝时若焦点已转移则不抢焦点，原样抛出原错误；
 * - 降级选择复制后清理临时控件并恢复焦点、选区与光标位置。
 */
export async function copyPlainText(value: string, doc?: Document | null): Promise<void> {
    if (typeof value !== "string") throw new Error("复制内容必须是文本");
    if (copyPending) throw new Error("前一次复制尚未完成，请稍候重试");
    copyPending = true;
    try {
        const ownerDoc = resolveOwnerDocument(doc);
        const initialActive = ownerDoc ? ownerDoc.activeElement : null;
        const clipboardError: { value: unknown } = { value: null };
        const wroteViaClipboard = await tryClipboardCopy(value, ownerDoc, clipboardError);
        if (wroteViaClipboard) {
            notifyCopySuccess(value);
            return;
        }
        const sameFocus = !ownerDoc || !initialActive || ownerDoc.activeElement === initialActive;
        if (clipboardError.value !== null && !sameFocus) {
            throw clipboardError.value;
        }
        await copyWithSelection(value, ownerDoc);
        notifyCopySuccess(value);
    } finally {
        copyPending = false;
    }
}

/**
 * 标准 Clipboard API 路径：把复制委托给 safeCopyText，并用只暴露 navigator.clipboard 的
 * 文档门面关闭其内部降级（降级由 copyWithSelection 负责恢复焦点/选区），同时保留原始拒绝错误。
 */
async function tryClipboardCopy(
    value: string,
    ownerDoc: Document | null,
    clipboardError: { value: unknown },
): Promise<boolean> {
    const ownerNav = (ownerDoc as AnyRecord | null)?.defaultView?.navigator ?? null;
    const fallbackNav = typeof navigator !== "undefined" ? navigator : null;
    const nav = ownerNav ?? fallbackNav;
    const clipboard = nav?.clipboard;
    if (!clipboard || typeof clipboard.writeText !== "function") return false;
    const write = clipboard.writeText.bind(clipboard);
    const clipboardOnlyDoc = {
        defaultView: {
            navigator: {
                clipboard: {
                    writeText: async (text: string) => {
                        try {
                            await write(text);
                        } catch (error) {
                            clipboardError.value = error;
                            throw error;
                        }
                    },
                },
            },
        },
    };
    return await safeCopyText(value, clipboardOnlyDoc as unknown as Document);
}

function notifyCopySuccess(val: string): void {
    if (typeof window !== "undefined" && typeof (window as any).__LV_NOTICE_HUB__ !== "undefined") {
        try {
            const previewText = val.length > 20 ? val.slice(0, 18) + "…" : val;
            (window as any).__LV_NOTICE_HUB__.post({
                id: `copy_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                mode: "capsule",
                source: "人脉",
                message: `已复制：${previewText.replace(/\n/g, " ")}`,
                duration: 1600,
                level: "success",
                createdAt: Date.now(),
                repeatCount: 1,
            });
        } catch { /* soft feedback */ }
    }
}

/** 同步降级路径：经 safeCopyText 的 textarea + execCommand 复制，并恢复焦点/选区/光标。 */
async function copyWithSelection(value: string, ownerDoc: Document | null): Promise<void> {
    if (!ownerDoc || typeof (ownerDoc as AnyRecord).execCommand !== "function") {
        throw new Error("当前环境无法自动复制，请手动选择内容复制");
    }
    const previous = ownerDoc.activeElement as HTMLElement | null;
    const selection = typeof (ownerDoc as AnyRecord).getSelection === "function" ? ownerDoc.getSelection() : null;
    const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
    const input = previous as unknown as HTMLInputElement | HTMLTextAreaElement | null;
    const start = typeof input?.selectionStart === "number" ? input.selectionStart : null;
    const end = typeof input?.selectionEnd === "number" ? input.selectionEnd : null;
    const direction = input?.selectionDirection;

    const appendHost = (ownerDoc.body ?? ownerDoc.documentElement ?? null) as AnyRecord | null;
    const fallbackDoc = {
        defaultView: { navigator: {} },
        body: appendHost ? {
            appendChild(node: AnyRecord) {
                const result = appendHost.appendChild(node);
                // 兼容极简 DOM mock：appendChild 不回写 parentNode 时补一个可移除的句柄，
                // 让 safeCopyText 的 finally 仍能调用 removeChild(area) 清理临时 textarea。
                if (node && !node.parentNode) {
                    node.parentNode = { removeChild: (child: AnyRecord) => child.remove?.() };
                }
                return result;
            },
        } : null,
        documentElement: ownerDoc.documentElement ?? null,
        createElement: typeof (ownerDoc as AnyRecord).createElement === "function"
            ? (tag: string) => {
                const element: AnyRecord = (ownerDoc as AnyRecord).createElement(tag);
                if (element && "readOnly" in element) element.readOnly = true;
                return element;
            }
            : undefined,
        execCommand: typeof (ownerDoc as AnyRecord).execCommand === "function"
            ? (command: string) => (ownerDoc as AnyRecord).execCommand(command)
            : undefined,
    };

    let copied = false;
    try {
        copied = await safeCopyText(value, fallbackDoc as unknown as Document);
    } finally {
        previous?.focus?.({ preventScroll: true } as FocusOptions);
        if (selection) {
            selection.removeAllRanges();
            for (const range of ranges) selection.addRange(range);
        }
        if (start !== null && end !== null && typeof input?.setSelectionRange === "function") {
            input.setSelectionRange(start, end, direction ?? undefined);
        }
    }
    if (!copied) throw new Error("当前环境未完成复制，请手动选择内容复制");
}
