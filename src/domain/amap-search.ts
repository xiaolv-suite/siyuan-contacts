/**
 * 高德地址检索的纯函数层：密钥清洗、请求 URL 构造、响应解析与选点回填。
 *
 * 隐私契约（Phase 2B）：
 * - 只允许发送用户主动输入的地址关键词与可选城市限域；
 * - 严禁拼接姓名、电话、公司、备注等任何联系人字段；
 * - 本模块不发起网络请求，密钥不进入任何返回值/错误消息。
 */
import {
    getDistrictsByCityCode,
    getProvinceByCode,
    normalizeContactLocation,
    normalizePreciseCoords,
    parseChinaRegionFromText,
    resolveChinaCityByAdcode,
    type ContactLocation,
    type ContactLocationKind,
} from "./china-regions.ts";
import { normalizeAmapAddressKeyword } from "./amap-uri.ts";

export const AMAP_INPUT_TIPS_ENDPOINT = "https://restapi.amap.com/v3/assistant/inputtips";
export const AMAP_KEY_MAX_LENGTH = 128;
export const AMAP_CITY_MAX_LENGTH = 40;
export const AMAP_KEYWORD_MAX_LENGTH = 80;

/** 高德 Web 服务 Key 清洗：去首尾空白/控制字符，限长；空值返回空串。 */
export function normalizeAmapWebServiceKey(raw: unknown): string {
    if (typeof raw !== "string") return "";
    const cleaned = raw
        .replace(/[\u0000-\u001f\u007f-\u009f]+/g, "")
        .replace(/\s+/g, "")
        .trim();
    return cleaned.slice(0, AMAP_KEY_MAX_LENGTH);
}

/** 只有同时开启开关且配置了合法 Key 才允许联网检索。 */
export function canUseAmapSearch(enabled: boolean | undefined, key: string | undefined): boolean {
    return enabled === true && normalizeAmapWebServiceKey(key).length > 0;
}

export interface AmapTipHit {
    id: string;
    /** 地点名称（如「望京SOHO」） */
    name: string;
    /** 省市区描述（高德原样，如「北京市朝阳区」） */
    district: string;
    /** 行政区划编码（可能为空） */
    adcode: string;
    /** 详细地址（可能为空） */
    address: string;
    lng: number;
    lat: number;
}

function readString(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

/** 解析 `lng,lat` 坐标串；非法返回 null。 */
export function parseAmapLocation(value: unknown): { lng: number; lat: number } | null {
    const text = readString(value);
    const match = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(text);
    if (!match) return null;
    return normalizePreciseCoords(Number(match[1]), Number(match[2]));
}

/**
 * 构造高德 inputtips 请求 URL。
 * 只写入 key/keyword/city/datatype 四个参数；keyword 与 city 均做长度裁剪。
 */
export function buildAmapInputTipsUrl(input: {
    keyword: string;
    key: string;
    city?: string;
}): string {
    const keyword = normalizeAmapAddressKeyword(input.keyword).slice(0, AMAP_KEYWORD_MAX_LENGTH);
    const key = normalizeAmapWebServiceKey(input.key);
    const city = readString(input.city).slice(0, AMAP_CITY_MAX_LENGTH);
    const params = new URLSearchParams();
    params.set("key", key);
    params.set("keywords", keyword);
    if (city) params.set("city", city);
    params.set("datatype", "all");
    return `${AMAP_INPUT_TIPS_ENDPOINT}?${params.toString()}`;
}

/**
 * 解析高德 inputtips 响应：只接受 status=1 且坐标合法的条目；
 * 非法/缺字段条目直接丢弃，不抛错（由 UI 走“无结果”提示）。
 */
export function parseAmapInputTips(payload: unknown): AmapTipHit[] {
    if (!payload || typeof payload !== "object") return [];
    const record = payload as Record<string, unknown>;
    if (record.status !== "1" && record.status !== 1) return [];
    const tips = Array.isArray(record.tips) ? record.tips : [];
    const hits: AmapTipHit[] = [];
    const seen = new Set<string>();
    for (const raw of tips) {
        if (!raw || typeof raw !== "object") continue;
        const tip = raw as Record<string, unknown>;
        const coords = parseAmapLocation(tip.location);
        if (!coords) continue;
        const name = readString(tip.name);
        const address = readString(tip.address);
        if (!name && !address) continue;
        const id = readString(tip.id) || `${coords.lng},${coords.lat}`;
        const dedupeKey = `${coords.lng},${coords.lat}|${name}|${address}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        hits.push({
            id,
            name,
            district: readString(tip.district),
            adcode: readString(tip.adcode),
            address,
            lng: coords.lng,
            lat: coords.lat,
        });
    }
    return hits;
}

/** 选点结果的展示地址：优先「区划 + 详细地址 + 地点名」，去重且不含联系人信息。 */
export function formatAmapTipAddress(tip: AmapTipHit): string {
    const parts = [tip.district, tip.address, tip.name]
        .map((part) => part.trim())
        .filter((part, index, list) => Boolean(part) && list.indexOf(part) === index);
    return parts.join(" ");
}

/** 移除地址坐标（用于清空地址文本时同步清除旧坐标）。 */
export function withoutPreciseCoords<T extends ContactLocation | undefined>(location: T): T | undefined {
    if (!location || (location.lng === undefined && location.lat === undefined)) return location;
    const next: ContactLocation = { ...location };
    delete next.lng;
    delete next.lat;
    return next as T;
}

/**
 * 手改/清空地址文本后清理旧坐标：地址与选点快照不一致时移除 lng/lat。
 * 返回新对象，不修改入参；无坐标时原样返回。
 */
export function clearPreciseCoordsOnManualEdit<T extends ContactLocation | undefined>(
    location: T,
    pickedAddress: string,
    currentText: string,
): T | undefined {
    if (!location) return location;
    const picked = pickedAddress.trim();
    const current = String(currentText ?? "").trim();
    if (picked && current === picked) return location;
    return withoutPreciseCoords(location);
}

/** 只有主地址（或尚未设置常住地）才把选点坐标同步进 resident。 */
export function shouldSyncResidentFromAddressChannel(isPrimary: boolean, hasResident: boolean): boolean {
    return isPrimary || !hasResident;
}

/** 保存渠道时只取与当前文本严格一致的选点坐标，避免手改后串坐标。 */
export function channelPreciseCoords(
    pickedLocation: ContactLocation | undefined,
    currentText: string,
): { lng: number; lat: number } | null {
    if (!pickedLocation) return null;
    if (pickedLocation.rawText?.trim() !== String(currentText ?? "").trim()) return null;
    return normalizePreciseCoords(pickedLocation.lng, pickedLocation.lat);
}

/** 地址是否带成对有效精确坐标。 */
export function hasPreciseCoords(location: ContactLocation | undefined | null): boolean {
    return Boolean(location && normalizePreciseCoords(location.lng, location.lat));
}

/** PersonEditDialog：地址文本变了但没有新选点 → 需要清掉 resident 旧坐标。 */
export function residentCoordsNeedClearOnAddressEdit(
    addressDirty: boolean,
    resident: ContactLocation | undefined | null,
    pickedLocation: ContactLocation | undefined | null,
): boolean {
    return addressDirty && hasPreciseCoords(resident) && !hasPreciseCoords(pickedLocation);
}

/**
 * PersonEditDialog 是否允许把地址编辑与 resident 绑定：
 * 主地址渠道、尚无 resident，或 resident 文本就是被编辑的主地址时才绑定。
 */
export function addressEditBoundToResident(
    channelIsPrimary: boolean,
    resident: ContactLocation | undefined | null,
    baseAddress: string | undefined | null,
): boolean {
    if (channelIsPrimary || !resident) return true;
    const residentText = String(resident.rawText ?? "").trim();
    const base = String(baseAddress ?? "").trim();
    return Boolean(residentText) && residentText === base;
}

/**
 * PersonDetail：手改/删除/替换主地址且无新选点时，是否需要清 resident 旧坐标。
 * 仅当该地址是主地址，或 resident 文本与该地址严格相等时才命中，绝不误伤非主地址。
 */
export function shouldClearResidentCoordsOnAddressMutation(
    locations: { resident?: ContactLocation } | undefined | null,
    previousAddress: string | undefined | null,
    isPrimary: boolean,
): boolean {
    const resident = locations?.resident;
    if (!hasPreciseCoords(resident)) return false;
    if (isPrimary) return true;
    const previous = String(previousAddress ?? "").replace(/\s+/g, "");
    const residentText = String(resident?.rawText ?? "").replace(/\s+/g, "");
    return Boolean(previous) && previous === residentText;
}

/** 只保留 rawText 的严格整段匹配；没有 rawText 的旧记录才退化为省市区串。 */
export function residentAddressCandidates(loc: ContactLocation): string[] {
    const rawText = String(loc.rawText ?? "").trim();
    if (rawText) return [rawText];
    return [`${loc.provinceName ?? ""}${loc.cityName ?? ""}${loc.districtName ?? ""}`].filter(Boolean);
}

/** 纯手填/选点保存导航地址时构建结构化位置：不继承旧坐标与旧区域。 */
export function buildNavigationContactLocation(
    address: string,
    coords: { lng: number; lat: number } | null,
    kind: ContactLocationKind,
): ContactLocation | undefined {
    const parsed = parseChinaRegionFromText(address, kind);
    // 无论是否选点，都不继承旧区域；选点只额外提供精确坐标。
    const seed = { ...(parsed ?? {}) };
    return normalizeContactLocation(
        {
            ...seed,
            kind,
            rawText: address,
            ...(coords ? { lng: coords.lng, lat: coords.lat } : {}),
        },
        kind,
    );
}

/**
 * 在联系人常住地中查找与某条地址渠道文本严格相等的精确坐标。
 * 仅整段文本（去空白）相等才命中，绝不做子串匹配；匹配不到返回 null。
 */
export function findPreciseCoordsForAddress(
    locations: { resident?: ContactLocation } | undefined | null,
    address: string | undefined | null,
): { lng: number; lat: number } | null {
    const target = String(address ?? "").replace(/\s+/g, "");
    if (!target) return null;
    const loc = locations?.resident;
    if (!loc) return null;
    const coords = normalizePreciseCoords(loc.lng, loc.lat);
    if (!coords) return null;
    const candidates = residentAddressCandidates(loc)
        .map((value) => value.replace(/\s+/g, ""))
        .filter(Boolean);
    return candidates.some((value) => value === target) ? coords : null;
}

/** 用高德自带结构化字段（adcode + district）解析省市区；adcode 不可用时才退回 district 的结构解析，不猜。 */
export function resolveAmapTipRegion(
    tip: Pick<AmapTipHit, "adcode" | "district" | "address" | "name">,
    kind: ContactLocationKind = "resident",
): ContactLocation | null {
    const city = resolveChinaCityByAdcode(tip.adcode);
    if (city) {
        const prov = getProvinceByCode(city.provinceCode);
        let districtName = "";
        let districtCode = "";
        const hydrated = getDistrictsByCityCode(city.provinceCode, city.cityCode)
            .find((d) => d.code === tip.adcode || (Boolean(tip.district) && tip.district.includes(d.name)));
        if (hydrated) {
            districtCode = hydrated.code;
            districtName = hydrated.name;
        }
        if (!districtName && tip.district) {
            let rest = tip.district.trim();
            for (const name of [city.provinceName, prov?.shortName ?? "", city.cityName, city.canonicalCity]) {
                if (name) rest = rest.replace(name, "");
            }
            rest = rest.trim();
            if (rest) districtName = rest;
        }
        return {
            kind,
            provinceCode: city.provinceCode,
            provinceName: city.provinceName,
            cityCode: city.cityCode,
            cityName: city.cityName,
            ...(districtName ? { ...(districtCode ? { districtCode } : {}), districtName } : {}),
        };
    }
    if (tip.district) {
        const parsed = parseChinaRegionFromText(tip.district, kind);
        if (parsed?.cityCode) return parsed;
    }
    return null;
}

/**
 * 将选点结果合并进结构化地址：
 * - 优先用高德 adcode/district 结构化字段；无结构化结果时不再从展示文本猜城市，保留 base 已有地区或仅 rawText；
 * - rawText 保存完整地址，供详情页地址渠道与手填逻辑复用；
 * - 精确坐标仅本地保存，不写入笔记正文。
 */
export function applyAmapTipToLocation(
    base: ContactLocation | undefined,
    tip: AmapTipHit,
    kind: ContactLocationKind = base?.kind ?? "resident",
): ContactLocation {
    const display = formatAmapTipAddress(tip) || tip.name || tip.address;
    const structured = resolveAmapTipRegion(tip, kind);
    const baseCityMismatch = Boolean(base && structured && base.cityCode && structured.cityCode && base.cityCode !== structured.cityCode);
    const baseSafe = baseCityMismatch
        ? (() => {
            const { provinceCode: _p, provinceName: _pn, cityCode: _c, cityName: _cn, districtCode: _d, districtName: _dn, ...rest } = base!;
            return rest;
        })()
        : (base ?? {});
    const merged = normalizeContactLocation(
        {
            ...baseSafe,
            ...(structured ?? {}),
            kind,
            rawText: display,
            lng: tip.lng,
            lat: tip.lat,
        },
        kind,
    );
    return merged ?? { kind, rawText: display, lng: tip.lng, lat: tip.lat };
}
