let modalCount = 0;

export function acquireModalBodyClass(): () => void {
    if (typeof document === "undefined" || !document.body) return () => {};
    modalCount += 1;
    document.body.classList.add("lvct-has-modal");
    let released = false;
    return () => {
        if (released) return;
        released = true;
        modalCount = Math.max(0, modalCount - 1);
        if (modalCount === 0) {
            document.body.classList.remove("lvct-has-modal");
        }
    };
}

export function attachDialogRootClass(node: HTMLElement, className: string) {
    const root = node.closest<HTMLElement>(".lvct-dialog-root");
    root?.classList.add(className);
    return {
        destroy() {
            root?.classList.remove(className);
        },
    };
}

/**
 * 思源 3.9+ 的 Dialog DOM 为外层 wrapper（dialog.element，.b3-dialog--open）包住内层 .b3-dialog；
 * 内层 .b3-dialog 才是 fixed 定位、承载宿主内联 z-index 的层级元素。
 * 旧版宿主与隔离 mock 中 dialog.element 自身即 .b3-dialog，这里一并兼容。
 */
export function resolveDialogLayerElement(hostElement: HTMLElement): HTMLElement | null {
    if (!hostElement) return null;
    if (hostElement.classList?.contains("b3-dialog")) return hostElement;
    return hostElement.querySelector<HTMLElement>(".b3-dialog");
}

/** 给对话框真实层级元素追加专用作用域类；仅用于显式层级约定的弹窗，不改全局 .b3-dialog 规则。 */
export function attachDialogLayerClass(hostElement: HTMLElement, className?: string): HTMLElement | null {
    const name = className?.trim();
    if (!hostElement || !name) return null;
    const layer = resolveDialogLayerElement(hostElement);
    layer?.classList?.add(name);
    return layer;
}
