/** 内层浮层优先消费原生弹窗的 Esc；以显式作用域回调避开宿主与 Svelte 委托监听的先后差异。 */
const scopes = new WeakMap<HTMLElement, () => void>();
/** 仅供 portal 浮层反查：WeakMap 不可遍历，保留一份可清理的元素集合。 */
const scopeElements = new Set<HTMLElement>();

export function registerDialogEscapeScope(element: HTMLElement, close: () => void): () => void {
    scopes.set(element, close);
    scopeElements.add(element);
    return () => {
        if (scopes.get(element) === close) {
            scopes.delete(element);
            scopeElements.delete(element);
        }
    };
}

export function dialogEscapeScope(target: HTMLElement): (() => void) | undefined {
    for (let element: HTMLElement | null = target; element; element = element.parentElement) {
        const close = scopes.get(element);
        if (close) return close;
    }
    // portal 到 body 的浮层不在原 wrap 的祖先链上；按“包含焦点的最内层已注册作用域”反查。
    let best: HTMLElement | null = null;
    for (const element of scopeElements) {
        if (element === target || !element.contains(target)) continue;
        if (!best || best.contains(element)) best = element;
    }
    return best ? scopes.get(best) : undefined;
}
