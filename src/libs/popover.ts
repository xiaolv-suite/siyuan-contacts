import { isImeComposing } from "./core/lv-ime";
/**
 * 自绘浮层定位原语（B02）：fixed 定位 + 视口内钳制。
 *
 * 为什么需要：absolute 定位的面板会被 overflow:auto 的滚动祖先（工作台 body、列表区）
 * 裁掉越界部分——真实宿主里表现为"菜单只剩右半截、像半透明"。
 * 思源自家的 .b3-menu 同样用 position:fixed（base.css 实证）。
 *
 * 用法（Svelte 5）：
 *   $effect(() => {
 *       if (!open || !wrap || !panel) return;
 *       return attachPopover(panel, wrap, () => (open = false));
 *   });
 * panel 为浮层元素，wrap 为"锚点 + 面板"的公共容器（点击其内不视为外部）。
 */

import { registerDialogEscapeScope } from "./dialog-escape-scope.ts";
import { resolvePortalRoot } from "./core/lv-window-bus.ts";

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 4;
/** Q-01：portal 浮层动态层级。基准沿用局部 --lvct-z-popover(200)，上限 1349 低于确认框 1350。 */
export const POPOVER_Z_BASE = 200;
export const POPOVER_Z_MAX = 1349;
export const POPOVER_PORTAL_Z_OFFSET = 50;
export function resolvePopoverZIndex(hostZIndex: unknown): number {
    const hostZ = typeof hostZIndex === "number" && Number.isFinite(hostZIndex) ? Math.floor(hostZIndex) : 0;
    return Math.min(POPOVER_Z_MAX, Math.max(POPOVER_Z_BASE, hostZ + POPOVER_PORTAL_Z_OFFSET));
}

export interface PopoverOptions {
    /** 定位锚点可以小于外部点击边界，例如带已选标签的选择器。 */
    anchor?: HTMLElement;
    /** 水平对齐方向：start 紧贴锚点左侧（下拉选择器首选），end 贴右侧。 */
    align?: "start" | "end";
    /** 是否将浮层最小宽度匹配为锚点宽度。 */
    matchAnchorWidth?: boolean;
    /** 优先向下展开并按下方剩余高度钳制 maxHeight，仅在下方空间极小时才向上翻转。 */
    preferBelow?: boolean;
    /** 默认滚动时关闭；输入法引起的 viewport 变化可改为重新定位。 */
    closeOnScroll?: boolean;
    /** 默认窗口尺寸变化时关闭；移动端软键盘打开会触发 resize。 */
    closeOnResize?: boolean;
    /** 仅复用定位与 ResizeObserver 钳制，由外层遮罩自行处理关闭时设为 true。 */
    disableOutsideClick?: boolean;
    /** 挂载期间将面板临时移入 document.body，逃离祖先 transform/filter 包含块。 */
    portalToBody?: boolean;
    /** Esc 收起时的回调，默认与 onClose 相同；需要归还焦点时单独传入。 */
    onEscape?: () => void;
}

export function attachPopover(
    panel: HTMLElement,
    wrap: HTMLElement,
    onClose: () => void,
    options: PopoverOptions = {},
): () => void {
    let placeholder: Comment | null = null;
    let portalRoot: HTMLElement | null = null;
    let prevTheme: string | null = null;
    let prevZIndex = "";
    let themeCopied = false;
    let portalClassAdded = false;
    let prevThemeMode: string | null = null;
    let themeModeCopied = false;
    // 弹窗容器常带 transform/filter，absolute/fixed 子元素会随之偏移；位于宿主弹窗内时默认迁入 body。
    const portalToBody = options.portalToBody
        ?? Boolean(wrap.closest?.(".b3-dialog__container, .b3-dialog, .lvct-dialog-root, .lvct-mobile-dialog"));
    const ownerDocument = (wrap as Element & { ownerDocument?: Document | null }).ownerDocument
        ?? (typeof document !== "undefined" ? document : null);
    portalRoot = ownerDocument ? resolvePortalRoot(wrap) : null;
    if (portalToBody && portalRoot && ownerDocument && panel.parentNode && panel.parentNode !== portalRoot) {
        placeholder = ownerDocument.createComment("lvct-popover");
        panel.parentNode.insertBefore(placeholder, panel);
        const themed = (wrap as Element & { closest?: (s: string) => Element | null }).closest?.("[data-lvct-theme]");
        const themeVal = themed?.getAttribute("data-lvct-theme");
        if (themeVal) {
            prevTheme = panel.getAttribute("data-lvct-theme");
            panel.setAttribute("data-lvct-theme", themeVal);
            themeCopied = true;
        }
        // 浮层被移入 body 后不再继承插件根上的 --lvct-* 令牌；补一个令牌作用域类，
        // 并按宿主明暗把 data-theme-mode 打到浮层上，避免地区面板等浮层在暗色下回退成亮色。
        if (!panel.classList?.contains?.("lvct-popover-portal")) {
            panel.classList?.add?.("lvct-popover-portal");
            portalClassAdded = true;
        }
        const root = ownerDocument.documentElement ?? portalRoot;
        const body = ownerDocument.body ?? portalRoot;
        const mode = root.getAttribute?.("data-theme-mode")
            ?? body.getAttribute?.("data-theme-mode")
            ?? (root.classList?.contains?.("dark") || body.classList?.contains?.("body--dark") || body.classList?.contains?.("theme--dark") ? "dark" : null);
        if (mode) {
            prevThemeMode = panel.getAttribute("data-theme-mode");
            panel.setAttribute("data-theme-mode", mode);
            themeModeCopied = true;
        }
        prevZIndex = panel.style.zIndex;
        const hostZ = Number((window as unknown as { siyuan?: { zIndex?: number } })?.siyuan?.zIndex) || 0;
        panel.style.zIndex = String(resolvePopoverZIndex(hostZ));
        portalRoot.appendChild(panel);
    }
    // 面板可能被 portal 到 body，宿主 Esc 作用域从焦点向上找不到 wrap；
    // 把关闭作用域注册在面板本身，保证嵌套浮层关闭顺序与宿主弹窗一致。
    const unregisterEscapeScope = registerDialogEscapeScope(panel, options.onEscape ?? onClose);
    const place = () => {
        const anchorRect = (options.anchor ?? wrap).getBoundingClientRect();
        // 先定到左上角测量自然尺寸，避免旧位置影响测量
        const previous = { visibility: panel.style.visibility };
        panel.style.visibility = "hidden";
        panel.style.left = "0px";
        panel.style.top = "0px";
        if (options.matchAnchorWidth && anchorRect.width > 0) {
            panel.style.minWidth = `${Math.round(anchorRect.width)}px`;
        }
        if (options.preferBelow) {
            panel.style.maxHeight = "";
        }
        const rect = panel.getBoundingClientRect();
        // Saved-view menu has a short empty state and reads best from the
        // anchor outward; right-aligning it can push the panel over the
        // sidebar when the anchor is near the content's left edge.
        const alignFromStart = options.align
            ? options.align === "start"
            : panel.classList.contains("lvct-people__viewsmenu");
        let left = alignFromStart ? anchorRect.left : anchorRect.right - rect.width;
        left = Math.max(VIEWPORT_MARGIN, Math.min(left, window.innerWidth - VIEWPORT_MARGIN - rect.width));
        const spaceBelow = Math.max(0, window.innerHeight - VIEWPORT_MARGIN - (anchorRect.bottom + ANCHOR_GAP));
        const spaceAbove = Math.max(0, anchorRect.top - ANCHOR_GAP - VIEWPORT_MARGIN);
        let top = anchorRect.bottom + ANCHOR_GAP;
        if (options.preferBelow) {
            if (spaceBelow >= 150 || spaceBelow >= spaceAbove) {
                if (rect.height > spaceBelow) {
                    panel.style.maxHeight = `${Math.max(120, Math.floor(spaceBelow))}px`;
                }
            } else {
                const effectiveH = Math.min(rect.height, spaceAbove);
                if (rect.height > spaceAbove) {
                    panel.style.maxHeight = `${Math.max(120, Math.floor(spaceAbove))}px`;
                }
                top = Math.max(VIEWPORT_MARGIN, anchorRect.top - effectiveH - ANCHOR_GAP);
            }
        } else if (top + rect.height > window.innerHeight - VIEWPORT_MARGIN) {
            const above = anchorRect.top - rect.height - ANCHOR_GAP;
            top = above >= VIEWPORT_MARGIN ? above : Math.max(VIEWPORT_MARGIN, window.innerHeight - VIEWPORT_MARGIN - rect.height);
        }
        // 锚点可能在滚动容器边缘甚至视口外（或内容异步增高后）：最终 top 必须再次钳制在视口内，
        // 不能仅以 anchorTop 反推后放行，否则向上翻转仍会把面板底边推出视口。
        top = Math.max(VIEWPORT_MARGIN, Math.min(top, window.innerHeight - VIEWPORT_MARGIN - rect.height));
        panel.style.left = `${Math.round(left)}px`;
        panel.style.top = `${Math.round(top)}px`;
        panel.style.visibility = previous.visibility;
    };

    const onScroll = (event: Event) => {
        // 面板内部的滚动（长列表）不关闭
        if (event.target instanceof Node && panel.contains(event.target)) return;
        if (options.closeOnScroll === false) place();
        else onClose();
    };
    const onResize = () => {
        if (options.closeOnResize === false) place();
        else onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
        if (isImeComposing(event)) return;
        const target = event.target as Node | null;
        if (event.key === "Escape" && !event.defaultPrevented && target && (panel.contains(target) || wrap.contains(target))) {
            event.preventDefault();
            onClose();
        }
    };
    let pointerStartedInside = false;
    const outside = (event: Event) => {
        const target = event.target as Node;
        if (!panel.contains(target) && !wrap.contains(target)) onClose();
    };
    const onPointerDown = (event: PointerEvent) => {
        const target = event.target as Node;
        pointerStartedInside = panel.contains(target) || wrap.contains(target);
        if (!pointerStartedInside) onClose();
    };
    // click 与 pointerdown 并听：键盘激活与测试合成 click 只派发 click
    const onClick = (event: MouseEvent) => {
        if (pointerStartedInside) {
            pointerStartedInside = false;
            return;
        }
        outside(event);
    };

    place();
    // Content can settle after the popover is first mounted (for example when
    // an async alias lookup finishes). Reposition whenever its measured size
    // changes so a panel that grows near the viewport edge is re-clamped.
    let resizeFrame: number | undefined;
    const resizeObserver = typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => {
            // Reposition after async content settles, while disconnecting
            // during measurement so visibility/style writes do not create a
            // ResizeObserver feedback loop in Chromium.
            if (resizeFrame !== undefined) return;
            resizeFrame = requestAnimationFrame(() => {
                resizeFrame = undefined;
                resizeObserver?.disconnect();
                place();
                resizeObserver?.observe(panel);
            });
        });
    resizeObserver?.observe(panel);
    const onDismissEvent = () => onClose();
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("lvct:dismiss-popovers", onDismissEvent);

    let active = true;
    const bindTimer = options.disableOutsideClick
        ? undefined
        : setTimeout(() => {
            if (!active) return;
            window.addEventListener("pointerdown", onPointerDown, true);
            window.addEventListener("click", onClick);
        }, 0);

    return () => {
        active = false;
        unregisterEscapeScope();
        if (bindTimer !== undefined) clearTimeout(bindTimer);
        resizeObserver?.disconnect();
        if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame);
        window.removeEventListener("scroll", onScroll, true);
        window.removeEventListener("resize", onResize);
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("lvct:dismiss-popovers", onDismissEvent);
        window.removeEventListener("pointerdown", onPointerDown, true);
        window.removeEventListener("click", onClick);
        if (placeholder) {
            if (themeCopied) {
                if (prevTheme === null) panel.removeAttribute("data-lvct-theme");
                else panel.setAttribute("data-lvct-theme", prevTheme);
            }
            if (themeModeCopied) {
                if (prevThemeMode === null) panel.removeAttribute("data-theme-mode");
                else panel.setAttribute("data-theme-mode", prevThemeMode);
            }
            if (portalClassAdded) panel.classList?.remove?.("lvct-popover-portal");
            panel.style.zIndex = prevZIndex;
            const marker = placeholder;
            placeholder = null;
            // 条件块卸载浮层时，Svelte 会先移除面板节点再执行 effect teardown。
            // 此时面板已不在 body：把脱离文档的节点塞回占位符会留下无法回收的
            // 幽灵浮层（多个下拉同时展开、点不掉）。仅在面板仍在挂载位置时才归位。
            if (panel.parentNode === portalRoot && marker.parentNode) {
                marker.parentNode.replaceChild(panel, marker);
            } else {
                marker.remove();
            }
        }
    };
}
