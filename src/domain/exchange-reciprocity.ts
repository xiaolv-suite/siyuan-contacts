/**
 * T-P2-07：礼尚平衡（纯函数）。
 * 按往来记录的收付方向与待办状态汇总「对方欠我 / 我欠对方」的平衡态势；
 * 已取消记录不参与平衡判断，只统计有效往来。
 */
import type { ExchangeKind, ExchangeRecord } from "./exchanges.ts";

export type ReciprocityStatus = "empty" | "settled" | "balanced" | "receivable_pending" | "payable_pending";

export interface ExchangeReciprocityBalance {
    activeCount: number;
    settledCount: number;
    openCount: number;
    cancelledCount: number;
    receivableCount: number;
    payableCount: number;
    openReceivableCount: number;
    openPayableCount: number;
    /** 待办净额：正数表示对方欠我更多，负数表示我欠对方更多。 */
    openNet: number;
    byKind: Record<ExchangeKind, { receivable: number; payable: number }>;
    status: ReciprocityStatus;
}

export function summarizeExchangeReciprocity(records: readonly ExchangeRecord[]): ExchangeReciprocityBalance {
    let activeCount = 0;
    let settledCount = 0;
    let openCount = 0;
    let cancelledCount = 0;
    let receivableCount = 0;
    let payableCount = 0;
    let openReceivableCount = 0;
    let openPayableCount = 0;
    const byKind: ExchangeReciprocityBalance["byKind"] = {
        money: { receivable: 0, payable: 0 },
        item: { receivable: 0, payable: 0 },
        favor: { receivable: 0, payable: 0 },
    };

    for (const record of records) {
        if (record.status === "cancelled") {
            cancelledCount += 1;
            continue;
        }
        activeCount += 1;
        const kind = byKind[record.kind];
        if (record.direction === "receivable") {
            kind.receivable += 1;
            receivableCount += 1;
            if (record.status === "open") openReceivableCount += 1;
        } else {
            kind.payable += 1;
            payableCount += 1;
            if (record.status === "open") openPayableCount += 1;
        }
        if (record.status === "open") openCount += 1;
        else if (record.status === "settled") settledCount += 1;
    }

    const openNet = openReceivableCount - openPayableCount;
    let status: ReciprocityStatus;
    if (activeCount === 0) status = "empty";
    else if (openCount === 0) status = "settled";
    else if (openNet === 0) status = "balanced";
    else if (openNet > 0) status = "receivable_pending";
    else status = "payable_pending";

    return {
        activeCount,
        settledCount,
        openCount,
        cancelledCount,
        receivableCount,
        payableCount,
        openReceivableCount,
        openPayableCount,
        openNet,
        byKind,
        status,
    };
}

export function reciprocityStatusLabel(status: ReciprocityStatus): string {
    switch (status) {
        case "empty": return "暂无有效往来";
        case "settled": return "往来已结清";
        case "balanced": return "礼尚平衡";
        case "receivable_pending": return "对方待还较多";
        case "payable_pending": return "我方待还较多";
    }
}
