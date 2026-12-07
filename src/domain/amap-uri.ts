/**
 * 高德 URI 的轻量纯函数（独立小模块：供详情页/地图共用，避免把离线地图算法打入主包）。
 * 只生成链接，不发起任何网络请求，也不做地理编码。
 */

/** 单条地址关键词的最大长度，避免异常长文本撑爆外链。 */
const AMAP_ADDRESS_KEYWORD_MAX = 200;

/**
 * 将用户选定的一条地址整理为可安全外发的关键词：
 * 只做本地清洗（去控制字符、折叠空白、按 code point 截断），不做任何地理编码或网络请求。
 */
export function normalizeAmapAddressKeyword(address: string | undefined | null): string {
    if (typeof address !== "string") return "";
    const cleaned = address
        .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
        .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\u061c\ufeff]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    // 按 Unicode code point 截断，先剔除孤代理，避免切裂 emoji 或让 encodeURIComponent 抛 URIError。
    const codePoints = Array.from(cleaned).filter((char) => !/^[\uD800-\uDFFF]$/.test(char));
    return codePoints.slice(0, AMAP_ADDRESS_KEYWORD_MAX).join("");
}

function validCoords(lng: unknown, lat: unknown): { lng: number; lat: number } | null {
    if (typeof lng !== "number" || typeof lat !== "number") return null;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
    return { lng: Math.round(lng * 1e6) / 1e6, lat: Math.round(lat * 1e6) / 1e6 };
}

/**
 * Phase 2A 安全基础：由用户主动选定的一条地址生成高德 URI 关键词搜索链接。
 * - 只接受地址文本本身，调用方不得拼接姓名、电话或其他联系人字段；
 * - 仅生成 `https://uri.amap.com/search?keyword=...`，不含坐标、position 或自动地理编码；
 * - 空地址返回空串，由调用方决定是否隐藏入口；
 * - 本函数为纯函数，不发起任何网络请求，地址只在用户点击外链时才会离开本地。
 */
export function buildAmapAddressSearchUri(address: string | undefined | null): string {
    const keyword = normalizeAmapAddressKeyword(address);
    if (!keyword) return "";
    return `https://uri.amap.com/search?keyword=${encodeURIComponent(keyword)}`;
}

/**
 * Phase 2B：有精确坐标时生成标记 URI；`name` 只放地址/地名，调用方绝不能传入联系人姓名。
 * 坐标非法的成对值时返回空串，由调用方回退关键词搜索。
 */
export function buildAmapMarkerUri(
    lng: number | undefined,
    lat: number | undefined,
    name: string | undefined | null,
): string {
    const coords = validCoords(lng, lat);
    const keyword = normalizeAmapAddressKeyword(name);
    if (!coords || !keyword) return "";
    return `https://uri.amap.com/marker?position=${coords.lng},${coords.lat}&name=${encodeURIComponent(keyword)}&coordinate=gaode&callnative=0`;
}

/** 有坐标走精准标记，无坐标回退关键词搜索（两条路径都只含单条地址）。 */
export function buildAmapAddressUri(
    address: string | undefined | null,
    coords?: { lng?: number; lat?: number } | null,
): string {
    const marker = buildAmapMarkerUri(coords?.lng, coords?.lat, address);
    if (marker) return marker;
    return buildAmapAddressSearchUri(address);
}

export type AmapNativePlatform = "android" | "ios";

/**
 * 手机端原生 scheme：有坐标直接打开高德标注，无坐标按关键词搜地点。
 * 只用于用户确认后的单条地址，仍不携带姓名、电话或联系人列表。
 */
export function buildAmapNativeUri(
    address: string | undefined | null,
    coords: { lng?: number; lat?: number } | null | undefined,
    platform: AmapNativePlatform,
): string {
    const keyword = normalizeAmapAddressKeyword(address);
    if (!keyword) return "";
    const scheme = platform === "ios" ? "iosamap" : "androidamap";
    const precise = validCoords(coords?.lng, coords?.lat);
    const source = "sourceApplication=siyuan-contacts";
    if (precise) {
        return `${scheme}://viewMap?${source}&poiname=${encodeURIComponent(keyword)}&lat=${precise.lat}&lon=${precise.lng}&dev=0`;
    }
    return `${scheme}://poi?${source}&keywords=${encodeURIComponent(keyword)}&dev=0`;
}

export interface AmapLaunchPlan {
    /** 浏览器/网页兜底；空串表示地址无效。 */
    readonly web: string;
    /** 手机原生 scheme；桌面或地址无效时为空串。 */
    readonly native: string;
}

/** 确认后的打开计划：手机优先原生 App，失败由调用方回退 web。 */
export function buildAmapLaunchPlan(
    address: string | undefined | null,
    coords: { lng?: number; lat?: number } | null | undefined,
    platform: AmapNativePlatform | "desktop",
): AmapLaunchPlan {
    const web = buildAmapAddressUri(address, coords);
    if (!web) return { web: "", native: "" };
    const native = platform === "desktop" ? "" : buildAmapNativeUri(address, coords, platform);
    return { web, native };
}

/**
 * 仅在用户确认后调用：生成单条地址 URI 并交给打开函数。
 * 取消/关闭路径不调用本函数，因此不会产生 `window.open`。
 * @returns 是否实际发起了打开动作（空地址/异常地址为 false）。
 */
export function openConfirmedAmapAddress(
    address: string | undefined | null,
    open: (uri: string) => void,
    coords?: { lng?: number; lat?: number } | null,
): boolean {
    const uri = buildAmapAddressUri(address, coords);
    if (!uri) return false;
    open(uri);
    return true;
}
