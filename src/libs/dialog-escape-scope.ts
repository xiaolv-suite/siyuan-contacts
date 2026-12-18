/**
 * 内层浮层优先消费原生弹窗的 Esc；以显式作用域回调避开宿主与 Svelte 委托监听的先后差异。
 *
 * 跨 chunk 单例（重要）：本模块同时被主包（ui-coordinator / 宿主关闭捕获监听）与懒加载分包
 * （offline-map 中的 LvctDialog、relation-graph 等）引用；打包器可能把同一模块复制进多个
 * 独立 bundle，模块级变量会各自持有不同的 WeakMap/Set，导致主包查不到分包注册的 scope。
 * 因此注册表懒初始化到 globalThis[Symbol.for("lvct.dialog-escape-scope.v1")]，保证所有
 * 主包/分包/动态导入实例共享同一注册表；仅使用 WeakMap + 可清理 Set，不新增内存泄漏。
 */
const ESCAPE_SCOPE_GLOBAL_KEY = Symbol.for("lvct.dialog-escape-scope.v1");

interface EscapeScopeRegistry {
    scopes: WeakMap<HTMLElement, () => void>;
    /** 仅供 portal 浮层反查：WeakMap 不可遍历，保留一份可清理的元素集合。 */
    scopeElements: Set<HTMLElement>;
}

type GlobalWithEscapeScope = typeof globalThis & { [key: symbol]: unknown };

function isEscapeScopeRegistry(value: unknown): value is EscapeScopeRegistry {
    if (!value || typeof value !== "object") return false;
    const candidate = value as Partial<EscapeScopeRegistry>;
    return Boolean(
        candidate.scopes
        && typeof candidate.scopes.get === "function"
        && typeof candidate.scopes.set === "function"
        && typeof candidate.scopes.delete === "function"
        && candidate.scopeElements
        && typeof candidate.scopeElements.has === "function"
        && typeof candidate.scopeElements.add === "function"
        && typeof candidate.scopeElements.delete === "function",
    );
}

function escapeScopeRegistry(): EscapeScopeRegistry {
    const host = globalThis as GlobalWithEscapeScope;
    const existing = host[ESCAPE_SCOPE_GLOBAL_KEY];
    if (isEscapeScopeRegistry(existing)) return existing;
    const created: EscapeScopeRegistry = {
        scopes: new WeakMap<HTMLElement, () => void>(),
        scopeElements: new Set<HTMLElement>(),
    };
    host[ESCAPE_SCOPE_GLOBAL_KEY] = created;
    return created;
}

export function registerDialogEscapeScope(element: HTMLElement, close: () => void): () => void {
    const { scopes, scopeElements } = escapeScopeRegistry();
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
    const { scopes, scopeElements } = escapeScopeRegistry();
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
