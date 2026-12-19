/**
 * 联系人视图「拖入解析」提示层状态机（纯函数）。
 *
 * 旧实现只用 ondragleave 的 e.target === e.currentTarget 复位可见状态，
 * 指针经过子元素或离开窗口时 dragleave 的 target 往往是子元素，提示层会卡死。
 * 这里用根容器上的 dragenter/dragleave 深度计数管理一次拖拽会话：
 * - 外部拖入（首次 dragenter）显示提示；
 * - 子元素间移动（成对 enter/leave）保持显示；
 * - 全部离开 / 放下 / 拖拽结束 / 窗口失焦一律复位；
 * - 用户主动关闭（Esc / 点空白 / 关闭按钮）后，同一拖拽会话内不再重开，
 *   但本次拖拽仍可正常落到根容器 ondrop；下一次新拖拽会重新显示。
 */
export interface PeopleDropHintState {
    /** 当前是否处于拖拽会话中 */
    dragging: boolean;
    /** 根容器内 dragenter - dragleave 的嵌套深度 */
    depth: number;
    /** 当前拖拽会话是否被用户主动关闭 */
    dismissed: boolean;
    /** 提示层是否显示 */
    visible: boolean;
}

export type PeopleDropHintDismissReason = "escape" | "backdrop" | "close-button" | "drop";

export function initialPeopleDropHintState(): PeopleDropHintState {
    return { dragging: false, depth: 0, dismissed: false, visible: false };
}

export function peopleDropHintEnter(state: PeopleDropHintState): PeopleDropHintState {
    if (!state.dragging) {
        return { dragging: true, depth: 1, dismissed: false, visible: true };
    }
    return { ...state, depth: state.depth + 1 };
}

export function peopleDropHintLeave(state: PeopleDropHintState): PeopleDropHintState {
    if (!state.dragging) return state;
    const depth = Math.max(0, state.depth - 1);
    if (depth > 0) return { ...state, depth };
    return initialPeopleDropHintState();
}

/** 放下、dragend、窗口失焦：一次拖拽会话彻底结束。 */
export function peopleDropHintEnd(_state: PeopleDropHintState): PeopleDropHintState {
    return initialPeopleDropHintState();
}

/** 用户主动关闭：立即隐藏，但保留 dragging/depth 以免同一会话的 dragover/dragenter 把提示层弹回来。 */
export function dismissPeopleDropHint(state: PeopleDropHintState): PeopleDropHintState {
    if (!state.visible) return state;
    return { ...state, dismissed: true, visible: false };
}

/** 判断一次指针事件后是否仍在视图内（供补充用途；主状态以 enter/leave 深度为准）。 */
export function isDragRelatedTargetInside(
    root: { contains?: (node: unknown) => boolean } | null | undefined,
    relatedTarget: unknown,
): boolean {
    if (!root || typeof root.contains !== "function" || !relatedTarget) return false;
    try {
        return root.contains(relatedTarget);
    } catch {
        return false;
    }
}
