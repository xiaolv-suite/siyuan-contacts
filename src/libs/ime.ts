/**
 * 兼容壳：人脉 IME 守卫统一复用共享 `core/lv-ime.ts`（T-W2-16 / Stage B core 原语）。
 * 旧调用方继续使用 `isImeComposingEvent` 别名；新代码直接使用 `isImeComposing`。
 */
export { isImeComposing, isImeComposing as isImeComposingEvent } from "./core/lv-ime";
