/**
 * 轻量异步请求作用域（基于 AbortController），防止快速切换联系人或组件卸载时
 * 过期异步请求回写覆盖最新状态（T-W3-07）。
 * 纯函数/标准 Web API 封装，零 DOM / Node / siyuan 依赖。
 */

export interface RequestScopeTicket {
    readonly signal: AbortSignal;
    readonly token: number;
    isCurrent(): boolean;
}

export interface RequestScope {
    /** 取消上一笔进行中的请求并开启新一轮作用域。 */
    next(): RequestScopeTicket;
    /** 当前活跃票据（未开启或已取消时为 null）。 */
    current(): RequestScopeTicket | null;
    /** 取消当前进行中的请求（用于切换对象或 onDestroy）。 */
    abort(): void;
    /** 判断指定 token 是否仍为当前有效且未取消。 */
    isCurrent(token: number): boolean;
    readonly activeToken: number;
}

export interface KeyedRequestScope {
    /** 为指定键开启新一轮请求作用域（自动取消该键上一笔在途请求）。 */
    next(key: string): RequestScopeTicket;
    /** 取消指定键的当前在途请求。 */
    abort(key: string): void;
    /** 取消全部键的在途请求（切换联系人或卸载组件时调用）。 */
    abortAll(): void;
    /** 判断指定键与 token 是否仍为当前有效且未取消。 */
    isCurrent(key: string, token: number): boolean;
}

export function createRequestScope(): RequestScope {
    let seq = 0;
    let controller: AbortController | null = null;
    let activeTicket: RequestScopeTicket | null = null;

    const isTokenCurrent = (token: number, signal: AbortSignal): boolean =>
        token === seq && !signal.aborted;

    return {
        get activeToken() {
            return seq;
        },
        next(): RequestScopeTicket {
            if (controller && !controller.signal.aborted) {
                controller.abort();
            }
            seq += 1;
            const token = seq;
            const nextController = new AbortController();
            controller = nextController;
            const ticket: RequestScopeTicket = {
                signal: nextController.signal,
                token,
                isCurrent: () => isTokenCurrent(token, nextController.signal),
            };
            activeTicket = ticket;
            return ticket;
        },
        current(): RequestScopeTicket | null {
            if (!activeTicket || !activeTicket.isCurrent()) return null;
            return activeTicket;
        },
        abort(): void {
            seq += 1;
            if (controller && !controller.signal.aborted) {
                controller.abort();
            }
            controller = null;
            activeTicket = null;
        },
        isCurrent(token: number): boolean {
            return Boolean(controller) && isTokenCurrent(token, controller!.signal);
        },
    };
}

export function createKeyedRequestScope(): KeyedRequestScope {
    const scopes = new Map<string, RequestScope>();

    const getOrCreate = (key: string): RequestScope => {
        let scope = scopes.get(key);
        if (!scope) {
            scope = createRequestScope();
            scopes.set(key, scope);
        }
        return scope;
    };

    return {
        next(key: string): RequestScopeTicket {
            return getOrCreate(key).next();
        },
        abort(key: string): void {
            const scope = scopes.get(key);
            if (scope) scope.abort();
        },
        abortAll(): void {
            for (const scope of scopes.values()) {
                scope.abort();
            }
            scopes.clear();
        },
        isCurrent(key: string, token: number): boolean {
            const scope = scopes.get(key);
            return scope ? scope.isCurrent(token) : false;
        },
    };
}
