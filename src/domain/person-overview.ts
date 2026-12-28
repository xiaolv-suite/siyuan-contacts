/**
 * 人物详情概览（快速浏览）纯函数：
 * - 地址与位置直接生成可读摘要（省市区/原文），不再用「已填写」占位；
 * - 各类结构化条目按固定优先级展示并限制条数，超出部分交给「完整档案」。
 */
import { formatContactLocation, type ContactLocation } from "./china-regions.ts";
import type { ContactChannel } from "./person-channels.ts";

export const OVERVIEW_ADDRESS_ROW_LIMIT = 3;

export interface OverviewAddressRow {
    id: string;
    label: string;
    /** 概览直接展示的紧凑地址文本（结构化地区或归一后的原文）。 */
    value: string;
    kind: "resident" | "hometown" | "channel";
    /** 供复制/高德跳转/编辑复用的地址渠道；常住地/老家为只读合成渠道。 */
    channel: ContactChannel;
}

export interface OverviewAddressRowsResult {
    rows: OverviewAddressRow[];
    hiddenCount: number;
}

function cleanAddressText(value: unknown): string {
    return String(value ?? "").replace(/\s+/g, " ").trim();
}

function locationChannel(id: string, label: string, displayValue: string, location: ContactLocation): ContactChannel {
    const raw = cleanAddressText(location.rawText);
    return {
        id,
        type: "address",
        label,
        value: raw || displayValue,
        isPrimary: true,
        ...(location.lng !== undefined ? { lng: location.lng } : {}),
        ...(location.lat !== undefined ? { lat: location.lat } : {}),
    };
}

export function buildOverviewAddressRows(input: {
    resident?: ContactLocation;
    hometown?: ContactLocation;
    cityDisplay?: string;
    addressChannels: readonly ContactChannel[];
    limit?: number;
}): OverviewAddressRowsResult {
    const rows: OverviewAddressRow[] = [];
    const residentText = formatContactLocation(input.resident) || cleanAddressText(input.cityDisplay);
    if (residentText) {
        rows.push({
            id: "__overview_resident__",
            label: "常住地",
            value: residentText,
            kind: "resident",
            channel: input.resident
                ? locationChannel("__overview_resident__", "常住地", residentText, input.resident)
                : { id: "__overview_resident__", type: "address", label: "常住地", value: residentText, isPrimary: true },
        });
    }
    const hometownText = formatContactLocation(input.hometown);
    if (hometownText && input.hometown) {
        rows.push({
            id: "__overview_hometown__",
            label: "老家",
            value: hometownText,
            kind: "hometown",
            channel: locationChannel("__overview_hometown__", "老家", hometownText, input.hometown),
        });
    }
    for (const channel of input.addressChannels) {
        const value = cleanAddressText(channel.value);
        if (!value) continue;
        rows.push({
            id: channel.id,
            label: channel.label?.trim() || "地址",
            value,
            kind: "channel",
            channel,
        });
    }
    const rawLimit = typeof input.limit === "number" && Number.isFinite(input.limit)
        ? Math.floor(input.limit)
        : OVERVIEW_ADDRESS_ROW_LIMIT;
    const limit = Math.max(0, rawLimit);
    return {
        rows: rows.slice(0, limit),
        hiddenCount: Math.max(0, rows.length - limit),
    };
}

export interface OverviewCapResult<T> {
    visible: T[];
    overflow: number;
}

/** 固定上限裁剪；不会改变优先级顺序。 */
export function capOverviewItems<T>(items: readonly T[], limit: number): OverviewCapResult<T> {
    const safeLimit = Math.max(0, Math.floor(Number.isFinite(limit) ? limit : 0));
    return {
        visible: items.slice(0, safeLimit),
        overflow: Math.max(0, items.length - safeLimit),
    };
}
