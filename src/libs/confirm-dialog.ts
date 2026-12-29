import { isImeComposing } from "./core/lv-ime";
import { confirm as siyuanConfirm, Dialog } from "siyuan";
import { lvLaunchpad } from "./lv-notice-kit";

export interface ConfirmDialogOptions {
    title?: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
}

export interface PromptDialogOptions {
    title?: string;
    message?: string;
    defaultValue?: string;
    placeholder?: string;
    confirmLabel?: string;
    cancelLabel?: string;
}

function escapeHtml(raw: string): string {
    return raw
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/**
 * 原生非阻塞输入对话框，避免 Electron 宿主与触屏端浏览器原生输入框的阻塞与失效
 */
export function promptDialog(options: PromptDialogOptions): Promise<string | null> {
    if (typeof Dialog === "function") {
        return new Promise((resolve) => {
            let settled = false;
            const dlg = new Dialog({
                title: options.title ?? "请输入",
                content: `
                    <div class="b3-dialog__content" style="padding: 16px 24px;">
                        ${options.message ? `<div class="b3-label__text" style="margin-bottom: 8px; font-size: 13px; color: var(--b3-theme-on-surface);">${escapeHtml(options.message)}</div>` : ""}
                        <input type="text" class="b3-text-field fn__block" placeholder="${escapeHtml(options.placeholder ?? "")}" value="${escapeHtml(options.defaultValue ?? "")}" style="width: 100%; box-sizing: border-box;" />
                    </div>
                    <div class="b3-dialog__action">
                        <button type="button" class="b3-button b3-button--cancel">${escapeHtml(options.cancelLabel ?? "取消")}</button>
                        <button type="button" class="b3-button b3-button--text">${escapeHtml(options.confirmLabel ?? "确定")}</button>
                    </div>
                `,
                width: typeof window !== "undefined" && window.innerWidth < 640 ? "90vw" : "420px",
                destroyCallback: () => {
                    if (!settled) {
                        settled = true;
                        resolve(null);
                    }
                },
            });

            const inputEl = dlg.element.querySelector<HTMLInputElement>("input.b3-text-field");
            const cancelBtn = dlg.element.querySelector<HTMLButtonElement>(".b3-button--cancel");
            const okBtn = dlg.element.querySelector<HTMLButtonElement>(".b3-button--text");

            const submit = () => {
                if (settled) return;
                settled = true;
                const val = inputEl?.value ?? "";
                dlg.destroy();
                resolve(val);
            };

            const cancel = () => {
                if (settled) return;
                settled = true;
                dlg.destroy();
                resolve(null);
            };

            cancelBtn?.addEventListener("click", cancel);
            okBtn?.addEventListener("click", submit);
            inputEl?.addEventListener("keydown", (e) => {
                if (isImeComposing(e)) return;
                if (e.key === "Enter") {
                    e.preventDefault();
                    submit();
                } else if (e.key === "Escape") {
                    e.preventDefault();
                    cancel();
                }
            });

            const isMobileFrontend = typeof lvLaunchpad?.isMobileFrontend === "function" && lvLaunchpad.isMobileFrontend();
            const touchOrNarrow = isMobileFrontend || (typeof window !== "undefined" && (window.innerWidth <= 680 || window.matchMedia?.("(pointer: coarse)")?.matches === true));
            if (touchOrNarrow) {
                setTimeout(() => cancelBtn?.focus(), 80);
            } else {
                setTimeout(() => {
                    inputEl?.focus();
                    inputEl?.select();
                }, 80);
            }
        });
    }

    // 非思源宿主不降级到浏览器阻塞输入框（无输入控件可达），返回取消由调用方处理
    return Promise.resolve(null);
}

/**
 * 自建 DOM 确认框（思源 Dialog）。用于 siyuan.confirm 不可用的宿主/单测环境，
 * 彻底替代浏览器阻塞确认框，保证 Electron 与移动端表现一致。
 */
function confirmWithDialog(options: ConfirmDialogOptions): Promise<boolean> {
    if (typeof Dialog !== "function") return Promise.resolve(false);
    return new Promise((resolve) => {
        let settled = false;
        const dlg = new Dialog({
            title: options.title ?? "确认",
            content: `
                <div class="b3-dialog__content" style="padding: 16px 24px; line-height: 1.65; font-size: 13px;">
                    ${escapeHtml(options.message)}
                </div>
                <div class="b3-dialog__action">
                    <button type="button" class="b3-button b3-button--cancel">${escapeHtml(options.cancelLabel ?? "取消")}</button>
                    <button type="button" class="b3-button ${options.danger ? "b3-button--error" : "b3-button--text"}">${escapeHtml(options.confirmLabel ?? "确认")}</button>
                </div>
            `,
            width: typeof window !== "undefined" && window.innerWidth < 640 ? "90vw" : "420px",
            destroyCallback: () => {
                if (!settled) {
                    settled = true;
                    resolve(false);
                }
            },
        });
        const cancelBtn = dlg.element.querySelector<HTMLButtonElement>(".b3-button--cancel");
        const okBtn = dlg.element.querySelector<HTMLButtonElement>(".b3-dialog__action .b3-button:last-child");
        const finish = (value: boolean) => {
            if (settled) return;
            settled = true;
            dlg.destroy();
            resolve(value);
        };
        cancelBtn?.addEventListener("click", () => finish(false));
        okBtn?.addEventListener("click", () => finish(true));
        dlg.element.addEventListener("keydown", (e) => {
            if (isImeComposing(e)) return;
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                finish(false);
            }
        });
        // 默认焦点在取消，防止误确认危险操作
        setTimeout(() => cancelBtn?.focus(), 80);
    });
}

/**
 * K-10：统一确认对话框服务。
 * 优先使用思源原生非阻塞确认弹窗（siyuan.confirm），避免浏览器阻塞确认框冻结渲染与自动化输入通道；
 * 在非宿主/单元测试环境中改用自建 DOM Dialog 确认框。
 */
export function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
    if (typeof siyuanConfirm === "function") {
        return new Promise((resolve) => {
            try {
                const before = new Set<HTMLElement>(
                    typeof document !== "undefined"
                        ? [...document.querySelectorAll<HTMLElement>(".b3-dialog")]
                        : [],
                );
                let claimed = false;
                const claim = () => {
                    if (claimed || typeof document === "undefined") return;
                    const candidates = [...document.querySelectorAll<HTMLElement>(".b3-dialog:not([data-lv-confirm-owned])")]
                        .filter((dialog) => !before.has(dialog));
                    if (candidates.length === 0) return;
                    const contentMatched = candidates.find((dialog) => {
                        const content = dialog.querySelector(".b3-dialog__content")?.textContent ?? "";
                        return options.message && content.includes(options.message);
                    });
                    const top = contentMatched ?? candidates[0];
                    claimed = true;
                    top.setAttribute("data-lv-confirm-owned", "1");
                    top.classList.add("lv-top-confirm");
                    // Q-01：统一走确认层令牌（1350），不再用 2000 压过统一层级梯子。
                    top.style.setProperty("z-index", "var(--lv-z-confirm, 1350)", "important");
                    if (options.confirmLabel) {
                        const okBtn = top.querySelector<HTMLButtonElement>(".b3-dialog__action .b3-button--text, .b3-dialog__action .b3-button--error");
                        if (okBtn) okBtn.textContent = options.confirmLabel;
                    }
                    if (options.cancelLabel) {
                        const cancelBtn = top.querySelector<HTMLButtonElement>(".b3-dialog__action .b3-button--cancel");
                        if (cancelBtn) cancelBtn.textContent = options.cancelLabel;
                    }
                };
                siyuanConfirm(
                    options.title ?? "确认",
                    options.message,
                    () => resolve(true),
                    () => resolve(false)
                );
                // 同帧并发：先尝试同步锁定本次新建的弹窗；若宿主延迟挂载，再下一帧按未认领队列顺序认领，
                // 避免两个 confirm 同时篡改最后一个 .b3-dialog。
                claim();
                if (!claimed && typeof requestAnimationFrame === "function" && typeof document !== "undefined") {
                    requestAnimationFrame(() => { claim(); });
                }
            } catch {
                resolve(false);
            }
        });
    }
    // 不降级到浏览器阻塞确认框（Electron 下会阻塞/丢失自定义按钮语义），改用自建 DOM 确认框
    return confirmWithDialog(options);
}
