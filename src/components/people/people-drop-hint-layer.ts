/**
 * 「拖入解析」提示层的浮层/焦点控制器（可注入依赖，便于无 DOM 单测）。
 *
 * - 打开时向 lvSurfaceStack 压入优先级 300 的一层，Esc 由生态统一栈派发；
 * - 遮罩空白、关闭按钮、Esc 都走同一条幂等关闭路径（释放焦点陷阱 + 弹栈 + 通知状态机）；
 * - 关闭后下一轮任务再把焦点还给打开前的元素；若浏览器已把焦点交给别的可交互控件则尊重它；
 * - 因拖拽结束/放下而卸载时只清理，不回焦、不调用 onDismiss（避免和后续打开窗口抢焦点）。
 */
export type PeopleDropHintLayerReason = "escape" | "backdrop" | "close-button" | "drop";

export interface DropHintFocusTarget {
    focus(): void;
    isConnected?: boolean;
}

export interface DropHintSurfaceHandle {
    id: string;
    type: "dialog";
    layer: "modal";
    priority: number;
    dismiss: () => boolean;
}

export interface PeopleDropHintLayerOptions {
    surfaceId?: string;
    surfaceStack: {
        push(handle: DropHintSurfaceHandle): () => void;
    };
    /** 激活焦点陷阱并返回释放函数 */
    activateTrap: () => () => void;
    onDismiss: (reason: PeopleDropHintLayerReason) => void;
    getPreviousActive?: () => DropHintFocusTarget | null;
    getActiveElement?: () => DropHintFocusTarget | null;
    isBody?: (el: DropHintFocusTarget | null) => boolean;
    schedule?: (fn: () => void) => void;
}

export interface PeopleDropHintLayer {
    /** 用户主动关闭（Esc / 点空白 / 关闭按钮）。重复调用幂等。 */
    dismiss(reason?: PeopleDropHintLayerReason): boolean;
    /** 组件卸载清理：不触发 onDismiss、不回焦。 */
    dispose(): void;
}

export function attachPeopleDropHintLayer(options: PeopleDropHintLayerOptions): PeopleDropHintLayer {
    const previousActive = options.getPreviousActive?.() ?? null;
    const releaseTrap = options.activateTrap();
    const schedule = options.schedule ?? ((fn: () => void) => { setTimeout(fn, 0); });
    const surfaceId = options.surfaceId ?? "lvct-people-drop-hint-layer";
    let settled = false;
    let disposed = false;

    const popSurface = options.surfaceStack.push({
        id: surfaceId,
        type: "dialog",
        layer: "modal",
        priority: 300,
        dismiss: () => {
            dismiss("escape");
            return true;
        },
    });

    function returnFocusAfterBrowserTurn(): void {
        const previous = previousActive;
        if (!previous || previous.isConnected === false) return;
        schedule(() => {
            // 主动关闭后组件会立即卸载（dispose 置 disposed）；回焦属于本次关闭，不能因此跳过。
            const active = options.getActiveElement?.() ?? null;
            if (active && active !== previous && !(options.isBody?.(active) ?? false)) {
                // 用户/浏览器已把焦点交给另一个可交互控件，尊重它。
                return;
            }
            try {
                previous.focus();
            } catch {
                // 元素已卸载等边缘情况忽略
            }
        });
    }

    function dismiss(reason: PeopleDropHintLayerReason = "escape"): boolean {
        if (settled) return false;
        settled = true;
        try { releaseTrap(); } catch { /* ignore */ }
        try { popSurface(); } catch { /* ignore */ }
        options.onDismiss(reason);
        returnFocusAfterBrowserTurn();
        return true;
    }

    function dispose(): void {
        if (disposed) return;
        disposed = true;
        if (settled) return;
        settled = true;
        try { releaseTrap(); } catch { /* ignore */ }
        try { popSurface(); } catch { /* ignore */ }
    }

    return { dismiss, dispose };
}
