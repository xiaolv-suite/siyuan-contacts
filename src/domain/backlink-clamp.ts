/**
 * 人物详情反链正文折叠：纯逻辑，便于单测阈值与展开状态。
 */

/** 内容高度超过折叠阈值（允许 2px 亚像素误差）。 */
export function isBacklinkOverflow(contentHeight: number, limit: number): boolean {
    const safeLimit = Number.isFinite(limit) && limit > 0 ? limit : 200;
    return Number.isFinite(contentHeight) && contentHeight > safeLimit + 2;
}

/** 切换单条反链的展开状态，保持其余条目不变。 */
export function toggleBacklinkExpanded(ids: readonly string[], id: string): string[] {
    if (!id) return [...ids];
    return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}
