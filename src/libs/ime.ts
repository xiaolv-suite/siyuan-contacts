/**
 * 人脉本地 IME 合成事件判定：避免给共享 lv-kit 投影 `lv-focus-trap.ts` 额外增加 export
 * 导致 kit 锁哈希漂移。焦点陷阱内部保留同实现；各 UI 入口统一从这里引用。
 */
export function isImeComposingEvent(e: KeyboardEvent): boolean {
    const ke = e as KeyboardEvent & { isComposing?: boolean; keyCode?: number };
    return ke.keyCode === 229 || Boolean(ke.isComposing);
}
