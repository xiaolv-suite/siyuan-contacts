/** D4：罗盘「记人脉互动」直达快速记录时的默认联系人选择（纯函数，便于单测）。 */

export interface QuickRecordDefaultPerson {
    docId: string;
}

/**
 * 默认联系人优先级：今日/待联络动作中第一位可达联系人 → 最近互动时间最新的联系人 → 名册第一位。
 * 只从已加载名册内选择，不按姓名猜测，也不会返回不存在的 docId。
 */
export function pickDefaultQuickRecordPerson<T extends QuickRecordDefaultPerson>(
    roster: readonly T[],
    preferredDocIds: readonly string[],
    recentInteractions: Readonly<Record<string, { occurredAt?: number } | undefined>> = {},
): T | undefined {
    if (roster.length === 0) return undefined;
    const byDocId = new Map(roster.map((person) => [person.docId, person]));
    for (const docId of preferredDocIds) {
        const matched = byDocId.get(docId);
        if (matched) return matched;
    }
    let latest: T | undefined;
    let latestAt = Number.NEGATIVE_INFINITY;
    for (const [docId, meta] of Object.entries(recentInteractions)) {
        const occurredAt = Number(meta?.occurredAt);
        if (!Number.isFinite(occurredAt) || occurredAt <= latestAt) continue;
        const matched = byDocId.get(docId);
        if (matched) {
            latest = matched;
            latestAt = occurredAt;
        }
    }
    return latest ?? roster[0];
}
