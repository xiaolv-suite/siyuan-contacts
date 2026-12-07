/**
 * 离线人脉地图纯函数域逻辑（Phase 1：零外网、零 API Key、零隐私外发）
 * 实现 doc#37 v2 的核心算法：
 * 1. 中国 360+ 地级市经纬度解析与等距投影；
 * 2. 一人多址角色化建模（work / home / school / hometown）；
 * 3. 默认「1 人 = 1 智能主锚点」，避免同人跨城重复计人数；
 * 4. 顶栏 4 视角（智能主位置 / 工作与组织 / 家庭与常住 / 籍贯与老家）；
 * 5. 选中多址联系人时生成跨城虚线轨迹（不改变全局气泡计数）。
 */

import type { ContactSummary } from "./person.ts";
import {
    formatContactLocation,
    normalizeChinaCityName,
    normalizePreciseCoords,
    parseChinaRegionFromText,
    resolveChinaCity,
    type ContactLocation,
    type ContactLocations,
    type MapAddressRole,
} from "./china-regions.ts";
import { extractCityFromAddress } from "./region.ts";

export type { MapAddressRole };
export type MapPerspective = "smart" | "work" | "home" | "hometown";

export interface MapProjectionConfig {
    minLng: number;
    maxLng: number;
    minLat: number;
    maxLat: number;
    width: number;
    height: number;
}

export interface OfflineMapProvince {
    code: string;
    name: string;
    rings: readonly (readonly [number, number][])[];
}

export interface OfflineMapDataset {
    version: number;
    projection: MapProjectionConfig;
    provinces: readonly OfflineMapProvince[];
    /** cityCode -> [canonicalCity, provinceShortName, lng, lat] */
    cities: Readonly<Record<string, readonly [string, string, number, number]>>;
    /** extraCityName -> [lng, lat, provinceShortName, code] */
    extraCities?: Readonly<Record<string, readonly [number, number, string, string]>>;
    /** overseasCityName -> [lng, lat, countryName] */
    overseas?: Readonly<Record<string, readonly [number, number, string]>>;
}

export interface ResolvedCityGeo {
    city: string;
    province: string;
    cityCode: string;
    lng: number;
    lat: number;
    isOverseas: boolean;
}

export interface PersonRoleLocation {
    role: MapAddressRole;
    city: string;
    province: string;
    cityCode: string;
    lng: number;
    lat: number;
    x: number;
    y: number;
    isOverseas: boolean;
    sourceText: string;
    isStarred?: boolean;
}

export interface MapPersonAnchor {
    person: ContactSummary;
    primary: PersonRoleLocation;
    allLocations: PersonRoleLocation[];
    isHometownOnly: boolean;
    overdueDays?: number;
    isOverdue: boolean;
}

/** 单人导航目标：详细地址/精确坐标优先，仅省市区时标记 needsDetail。 */
export interface PersonNavigationTarget {
    address: string;
    lng?: number;
    lat?: number;
    hasDetail: boolean;
    role: MapAddressRole;
    roleLabel: string;
    /** 同源地址渠道 id（若有），保存时按该渠道写回 */
    channelId?: string;
    /** 目标地址所属城市（用于高德搜索限域；未知则空） */
    city?: string;
}

export interface MapCityCluster {
    city: string;
    province: string;
    cityCode: string;
    lng: number;
    lat: number;
    x: number;
    y: number;
    isOverseas: boolean;
    totalCount: number;
    residentCount: number;
    hometownOnlyCount: number;
    overdueCount: number;
    entries: MapPersonAnchor[];
}

export interface MapTrajectorySegment {
    from: PersonRoleLocation;
    to: PersonRoleLocation;
}

export interface OfflineMapSummary {
    clusters: MapCityCluster[];
    overseasClusters: MapCityCluster[];
    unlocatedPeople: ContactSummary[];
    locatedCount: number;
    totalPeople: number;
}

export const ROLE_LABELS: Record<MapAddressRole, string> = {
    work: "工作",
    home: "居住",
    school: "求学",
    hometown: "籍贯",
};

const WORK_LABEL_RE = /公司|工作|办公|企业|商务|单位|职场|office|work|company/i;
const HOME_LABEL_RE = /家|住址|住宅|居住|常住|收件|快递|私人|home|residence/i;
const SCHOOL_LABEL_RE = /学校|校园|大学|学院|高校|在读|求学|school|university|college/i;
const HOMETOWN_LABEL_RE = /籍贯|老家|故乡|祖籍|家乡|出生|hometown/i;

export const DEFAULT_CHINA_PROJECTION: MapProjectionConfig = {
    minLng: 73.5,
    maxLng: 135.2,
    minLat: 17.8,
    maxLat: 53.8,
    width: 800,
    height: 580,
};

/** 经纬度等距投影至 SVG 画布坐标（考虑中国中纬度 cos(35°) 纵横比校正） */
export function projectChinaLngLat(
    lng: number,
    lat: number,
    proj: MapProjectionConfig = DEFAULT_CHINA_PROJECTION,
): { x: number; y: number } {
    const padX = 28;
    const padY = 24;
    const innerW = proj.width - padX * 2;
    const innerH = proj.height - padY * 2;
    const cosLat = Math.cos((35.5 * Math.PI) / 180);
    const spanX = (proj.maxLng - proj.minLng) * cosLat;
    const spanY = proj.maxLat - proj.minLat;
    const scale = Math.min(innerW / spanX, innerH / spanY);
    const drawW = spanX * scale;
    const drawH = spanY * scale;
    const offsetX = padX + (innerW - drawW) / 2;
    const offsetY = padY + (innerH - drawH) / 2;
    const x = offsetX + (lng - proj.minLng) * cosLat * scale;
    const y = offsetY + (proj.maxLat - lat) * scale;
    return {
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
    };
}

export function provincePolygonPath(
    rings: readonly (readonly [number, number][])[],
    proj: MapProjectionConfig = DEFAULT_CHINA_PROJECTION,
): string {
    const parts: string[] = [];
    for (const ring of rings) {
        if (ring.length < 2) continue;
        const cmds = ring.map(([lng, lat], idx) => {
            const { x, y } = projectChinaLngLat(lng, lat, proj);
            return `${idx === 0 ? "M" : "L"}${x},${y}`;
        });
        parts.push(`${cmds.join(" ")} Z`);
    }
    return parts.join(" ");
}

/** 根据城市名、城市编码或自由地址文本解析经纬度坐标（覆盖 380+ 国内/海外城市） */
export function resolveCityGeo(
    cityOrText: string | undefined,
    dataset: OfflineMapDataset,
): ResolvedCityGeo | null {
    if (!cityOrText) return null;
    const trimmed = cityOrText.trim();
    if (!trimmed) return null;

    // 1. 直接命中 GB 城市编码
    const byCode = dataset.cities[trimmed];
    if (byCode) {
        return {
            city: byCode[0],
            province: byCode[1],
            cityCode: trimmed,
            lng: byCode[2],
            lat: byCode[3],
            isOverseas: false,
        };
    }

    // 2. 命中额外国内城市/县级热点（昆山、义乌、顺德、雄安等）
    if (dataset.extraCities) {
        const normalized = normalizeChinaCityName(trimmed) || trimmed;
        for (const [name, info] of Object.entries(dataset.extraCities)) {
            if (trimmed === name || normalized === name || trimmed.includes(name)) {
                return {
                    city: name,
                    province: info[2],
                    cityCode: info[3],
                    lng: info[0],
                    lat: info[1],
                    isOverseas: false,
                };
            }
        }
    }

    // 3. 标准中国省市区字典解析
    const resolved = resolveChinaCity(trimmed);
    if (resolved) {
        const geo = dataset.cities[resolved.cityCode];
        if (geo) {
            return {
                city: geo[0],
                province: geo[1],
                cityCode: resolved.cityCode,
                lng: geo[2],
                lat: geo[3],
                isOverseas: false,
            };
        }
    }

    // 4. 自由地址文本城市提取兜底
    const fromAddr = extractCityFromAddress(trimmed);
    if (fromAddr) {
        const again = resolveChinaCity(fromAddr.city);
        if (again && dataset.cities[again.cityCode]) {
            const geo = dataset.cities[again.cityCode];
            return {
                city: geo[0],
                province: geo[1],
                cityCode: again.cityCode,
                lng: geo[2],
                lat: geo[3],
                isOverseas: false,
            };
        }
    }

    // 5. 海外主要城市匹配
    if (dataset.overseas) {
        for (const [name, info] of Object.entries(dataset.overseas)) {
            if (trimmed === name || trimmed.toLowerCase().includes(name.toLowerCase())) {
                return {
                    city: name,
                    province: info[2],
                    cityCode: `overseas:${name}`,
                    lng: info[0],
                    lat: info[1],
                    isOverseas: true,
                };
            }
        }
    }

    return null;
}

function makeRoleLocation(
    role: MapAddressRole,
    geo: ResolvedCityGeo,
    sourceText: string,
    proj: MapProjectionConfig,
    isStarred = false,
): PersonRoleLocation {
    const pt = projectChinaLngLat(geo.lng, geo.lat, proj);
    return {
        role,
        city: geo.city,
        province: geo.province,
        cityCode: geo.cityCode,
        lng: geo.lng,
        lat: geo.lat,
        x: pt.x,
        y: pt.y,
        isOverseas: geo.isOverseas,
        sourceText,
        ...(isStarred ? { isStarred: true } : {}),
    };
}

/** 提取联系人的全部角色化地址（兼容旧单值地址、多渠道、结构化 locations 与组织归属） */
export function extractPersonRoleLocations(
    person: ContactSummary,
    dataset: OfflineMapDataset,
): PersonRoleLocation[] {
    const proj = dataset.projection ?? DEFAULT_CHINA_PROJECTION;
    const byRole = new Map<MapAddressRole, PersonRoleLocation>();
    const put = (
        role: MapAddressRole,
        text: string | undefined,
        isStarred = false,
        precise?: { lng: number; lat: number },
    ) => {
        if (!text || !text.trim()) return;
        const geo = resolveCityGeo(text, dataset);
        if (!geo) return;
        const preciseGeo = precise ? { ...geo, lng: precise.lng, lat: precise.lat } : geo;
        const existing = byRole.get(role);
        if (!existing || (isStarred && !existing.isStarred)) {
            // 默认只落到城市名，避免把街道门牌写入地图数据层；结构化地址随后用更细的安全展示覆盖。
            byRole.set(role, makeRoleLocation(role, preciseGeo, geo.city || geo.province, proj, isStarred));
        }
    };

    // 离线地图绝不展示街道门牌：有结构化省市区时只显示到区，仅有自由文本时回退到解析出的城市。
    const safeDisplay = (loc: ContactLocation, fallbackText: string): string => {
        const structured = formatContactLocation(loc);
        if (!structured) return fallbackText;
        if (!loc.rawText || structured !== loc.rawText) return structured;
        return "";
    };

    const manualPrimaryRole = person.locations?.mapPrimaryRole;

    // 1. 结构化 locations.resident & locations.hometown（有精确坐标时优先投影）
    if (person.locations?.resident) {
        const res = person.locations.resident;
        const resQuery = res.cityCode || res.cityName || res.rawText;
        const resDisplay = safeDisplay(res, "") || res.cityName || res.provinceName || resolveCityGeo(resQuery ?? "", dataset)?.city || "";
        const resPrecise = normalizePreciseCoords(res.lng, res.lat) ?? undefined;
        put("home", resQuery, manualPrimaryRole === "home", resPrecise);
        const homeLoc = byRole.get("home");
        if (homeLoc && resDisplay) {
            homeLoc.sourceText = resDisplay;
        }
    }
    if (person.locations?.hometown) {
        const ht = person.locations.hometown;
        const htQuery = ht.cityCode || ht.cityName || ht.rawText;
        const htDisplay = safeDisplay(ht, "") || ht.cityName || ht.provinceName || resolveCityGeo(htQuery ?? "", dataset)?.city || "";
        const htPrecise = normalizePreciseCoords(ht.lng, ht.lat) ?? undefined;
        put("hometown", htQuery, manualPrimaryRole === "hometown", htPrecise);
        const htLoc = byRole.get("hometown");
        if (htLoc && htDisplay) {
            htLoc.sourceText = htDisplay;
        }
    }

    // 2. 多维通讯条目 channels（按 label 区分 work / home / school / hometown）
    if (Array.isArray(person.channels)) {
        for (const ch of person.channels) {
            if (ch.type !== "address" || !ch.value?.trim()) continue;
            const label = ch.label || "";
            let role: MapAddressRole = "home";
            if (HOMETOWN_LABEL_RE.test(label) || HOMETOWN_LABEL_RE.test(ch.value)) role = "hometown";
            else if (WORK_LABEL_RE.test(label)) role = "work";
            else if (SCHOOL_LABEL_RE.test(label)) role = "school";
            else if (HOME_LABEL_RE.test(label)) role = "home";
            put(role, ch.value, Boolean(ch.isPrimary) || manualPrimaryRole === role);
        }
    }

    // 3. 兼容旧单值 address 字段
    if (person.address?.trim()) {
        const role: MapAddressRole = HOMETOWN_LABEL_RE.test(person.address) ? "hometown" : "home";
        put(role, person.address, manualPrimaryRole === role);
    }

    // 4. 组织/学校名称中提取城市兜底（仅当该角色尚未解析出城市时）
    if (person.profile?.affiliations?.state === "known") {
        const works = person.profile.affiliations.value.work ?? [];
        for (const w of works) {
            if (!byRole.has("work") && w.orgName) {
                put("work", w.orgName, manualPrimaryRole === "work");
            }
        }
        const edus = person.profile.affiliations.value.education ?? [];
        for (const e of edus) {
            if (!byRole.has("school") && e.orgName) {
                put("school", e.orgName, manualPrimaryRole === "school");
            }
        }
    }

    // 5. 标签城市兜底（排除显式籍贯/老家标签，仅当无 home 时）
    if (!byRole.has("home") && Array.isArray(person.tags)) {
        for (const tag of person.tags) {
            const t = tag.trim();
            if (!t) continue;
            if (HOMETOWN_LABEL_RE.test(t)) {
                if (!byRole.has("hometown")) {
                    const parsed = parseChinaRegionFromText(t, "hometown");
                    if (parsed?.cityCode || parsed?.cityName) {
                        put("hometown", parsed.cityCode || parsed.cityName, manualPrimaryRole === "hometown");
                    }
                }
                continue;
            }
            if (!byRole.has("home")) {
                put("home", t, manualPrimaryRole === "home");
            }
        }
    }

    return [...byRole.values()];
}

function inferSmartRoleOrder(person: ContactSummary): readonly MapAddressRole[] {
    const group = (person.group || "").trim();
    const tagsText = (person.tags ?? []).join(" ");
    const hasWorkAffiliation = Boolean(
        person.profile?.affiliations?.state === "known" && person.profile.affiliations.value.work?.length,
    );
    const hasEduAffiliation = Boolean(
        person.profile?.affiliations?.state === "known" && person.profile.affiliations.value.education?.length,
    );

    if (/同学|学生|在读|校友/.test(group) || /同学|学生|在读/.test(tagsText) || (hasEduAffiliation && !hasWorkAffiliation)) {
        return ["school", "home", "work", "hometown"];
    }
    if (/家人|亲属|亲戚|密友|朋友/.test(group) || /家人|亲属|挚友/.test(tagsText)) {
        return ["home", "work", "school", "hometown"];
    }
    if (/同事|客户|合作|伙伴|商务|投资/.test(group) || /客户|同事|商务|职场/.test(tagsText) || hasWorkAffiliation) {
        return ["work", "home", "school", "hometown"];
    }
    return ["home", "work", "school", "hometown"];
}

/** 为单人按视角选出唯一的地图主锚点（默认 1 人 = 1 点，杜绝重复计人数） */
export function selectPrimaryAnchorForPerson(
    person: ContactSummary,
    perspective: MapPerspective,
    dataset: OfflineMapDataset,
    overdueDays?: number,
): MapPersonAnchor | null {
    const allLocations = extractPersonRoleLocations(person, dataset);
    if (allLocations.length === 0) return null;

    let chosen: PersonRoleLocation | undefined;
    if (perspective === "work") {
        chosen = allLocations.find((l) => l.role === "work");
    } else if (perspective === "home") {
        chosen = allLocations.find((l) => l.role === "home");
    } else if (perspective === "hometown") {
        chosen = allLocations.find((l) => l.role === "hometown");
    } else {
        // 智能主位置：手动星标优先 → 身份/关系推断顺序
        chosen = allLocations.find((l) => l.isStarred);
        if (!chosen) {
            for (const role of inferSmartRoleOrder(person)) {
                chosen = allLocations.find((l) => l.role === role);
                if (chosen) break;
            }
        }
    }

    if (!chosen) return null;
    const isHometownOnly = allLocations.every((l) => l.role === "hometown");
    const isOverdue = typeof overdueDays === "number" && overdueDays >= 60;

    return {
        person,
        primary: chosen,
        allLocations,
        isHometownOnly,
        ...(typeof overdueDays === "number" ? { overdueDays } : {}),
        isOverdue,
    };
}

export interface BuildMapClustersOptions {
    perspective?: MapPerspective;
    groupFilter?: string;
    overdueOnly?: boolean;
    /** personDocId -> 距上次互动天数（无互动者可为 undefined 或 Infinity） */
    lastDaysAgoByDocId?: ReadonlyMap<string, number>;
}

/** 将全体联系人聚合成城市气泡集群，严格保证 1 人最多进入 1 个城市气泡 */
export function buildOfflineMapClusters(
    people: readonly ContactSummary[],
    dataset: OfflineMapDataset,
    options: BuildMapClustersOptions = {},
): OfflineMapSummary {
    const perspective = options.perspective ?? "smart";
    const groupFilter = (options.groupFilter ?? "").trim();
    const overdueOnly = Boolean(options.overdueOnly);
    const daysMap = options.lastDaysAgoByDocId;

    const domesticMap = new Map<string, MapCityCluster>();
    const overseasMap = new Map<string, MapCityCluster>();
    const unlocatedPeople: ContactSummary[] = [];

    let scopedTotal = 0;
    let locatedCount = 0;

    for (const person of people) {
        if (person.isSelf) continue;
        if (groupFilter && person.group !== groupFilter) continue;
        const daysAgo = daysMap?.get(person.docId);
        if (overdueOnly && (daysAgo === undefined || daysAgo < 60)) continue;

        scopedTotal += 1;
        const anchor = selectPrimaryAnchorForPerson(person, perspective, dataset, daysAgo);
        if (!anchor) {
            unlocatedPeople.push(person);
            continue;
        }

        locatedCount += 1;
        const targetMap = anchor.primary.isOverseas ? overseasMap : domesticMap;
        const key = anchor.primary.cityCode || anchor.primary.city;
        let cluster = targetMap.get(key);
        if (!cluster) {
            cluster = {
                city: anchor.primary.city,
                province: anchor.primary.province,
                cityCode: anchor.primary.cityCode,
                lng: anchor.primary.lng,
                lat: anchor.primary.lat,
                x: anchor.primary.x,
                y: anchor.primary.y,
                isOverseas: anchor.primary.isOverseas,
                totalCount: 0,
                residentCount: 0,
                hometownOnlyCount: 0,
                overdueCount: 0,
                entries: [],
            };
            targetMap.set(key, cluster);
        }
        cluster.entries.push(anchor);
        cluster.totalCount += 1;
        if (anchor.isHometownOnly && perspective === "smart") {
            cluster.hometownOnlyCount += 1;
        } else {
            cluster.residentCount += 1;
        }
        if (anchor.isOverdue) {
            cluster.overdueCount += 1;
        }
    }

    const sortClusters = (map: Map<string, MapCityCluster>): MapCityCluster[] =>
        [...map.values()]
            .map((c) => ({
                ...c,
                entries: [...c.entries].sort((a, b) => a.person.name.localeCompare(b.person.name, "zh-CN")),
            }))
            .sort((a, b) => b.totalCount - a.totalCount || a.city.localeCompare(b.city, "zh-CN"));

    return {
        clusters: sortClusters(domesticMap),
        overseasClusters: sortClusters(overseasMap),
        unlocatedPeople,
        locatedCount,
        totalPeople: scopedTotal,
    };
}

/** 选中多址联系人时计算跨城虚线轨迹段（工作地 ↔ 居住地 ↔ 求学地 ↔ 籍贯） */
export function buildPersonTrajectory(anchor: MapPersonAnchor | null | undefined): MapTrajectorySegment[] {
    if (!anchor || anchor.allLocations.length < 2) return [];
    // 按不同城市去重，保留角色先后
    const orderedRoles: MapAddressRole[] = ["work", "home", "school", "hometown"];
    const distinct: PersonRoleLocation[] = [];
    const seenCities = new Set<string>();
    for (const role of orderedRoles) {
        const loc = anchor.allLocations.find((l) => l.role === role);
        if (!loc || loc.isOverseas) continue;
        const cityKey = loc.cityCode || loc.city;
        if (seenCities.has(cityKey)) continue;
        seenCities.add(cityKey);
        distinct.push(loc);
    }
    if (distinct.length < 2) return [];
    const segments: MapTrajectorySegment[] = [];
    for (let i = 0; i < distinct.length - 1; i++) {
        segments.push({ from: distinct[i], to: distinct[i + 1] });
    }
    return segments;
}

/**
 * 切换某人的「地图主位置」手动星标：
 * - 传入未星标的角色 → 设为该角色（智能视角最高优先级）；
 * - 再次传入同一角色 → 清除星标，恢复按身份/分组智能选点。
 * 仅改动 mapPrimaryRole，保留常住地/籍贯等原有地址，绝不清空用户数据。
 */
export function toggleMapPrimaryRole(
    locations: ContactLocations | undefined,
    role: MapAddressRole,
): ContactLocations {
    const next: ContactLocations = { ...(locations ?? {}) };
    if (next.mapPrimaryRole === role) {
        delete next.mapPrimaryRole;
    } else {
        next.mapPrimaryRole = role;
    }
    return next;
}

export { buildAmapAddressSearchUri, normalizeAmapAddressKeyword, openConfirmedAmapAddress } from "./amap-uri.ts";

/** 生成免 Key 高德 URI 导航链接（仅由用户主动点击触发跳转） */
export function buildAmapNavigationUri(cityName: string, lng?: number, lat?: number): string {
    const cleanName = cityName.trim() || "目的地";
    if (typeof lng === "number" && Number.isFinite(lng) && typeof lat === "number" && Number.isFinite(lat)) {
        return `https://uri.amap.com/marker?position=${lng.toFixed(6)},${lat.toFixed(6)}&name=${encodeURIComponent(cleanName)}`;
    }
    return `https://uri.amap.com/search?keyword=${encodeURIComponent(cleanName)}`;
}

function normalizeNavText(value: string | undefined | null): string {
    return String(value ?? "").replace(/\s+/g, "");
}

/** 判断一段地址是否只是城市/省市区级别（不含街道门牌或地点名）。 */
function isRegionOnlyAddress(
    address: string,
    loc: PersonRoleLocation | undefined,
    structured: { provinceName?: string; cityName?: string; districtName?: string } | undefined,
): boolean {
    const target = normalizeNavText(address);
    if (!target) return true;
    const parsed = parseChinaRegionFromText(address);
    const province = structured?.provinceName ?? parsed?.provinceName ?? loc?.province ?? "";
    const city = structured?.cityName ?? parsed?.cityName ?? loc?.city ?? "";
    const district = structured?.districtName ?? parsed?.districtName ?? "";
    const regionTexts = new Set(
        [
            province,
            city,
            district,
            `${province}${city}`,
            `${province}${city}${district}`,
            loc?.city,
            loc?.province,
            loc?.sourceText,
            loc ? `${loc.province}${loc.city}` : "",
        ].map((value) => normalizeNavText(value)).filter(Boolean),
    );
    return regionTexts.has(target);
}

const NAV_ROLE_LABEL: Record<MapAddressRole, string> = {
    work: "工作",
    home: "常住",
    school: "学校",
    hometown: "籍贯",
};

export const NAV_ROLE_CHANNEL_LABEL: Record<MapAddressRole, string> = {
    work: "公司地址",
    home: "家庭住址",
    school: "学校地址",
    hometown: "籍贯地址",
};

function navRolePattern(role: MapAddressRole): RegExp {
    if (role === "work") return WORK_LABEL_RE;
    if (role === "school") return SCHOOL_LABEL_RE;
    if (role === "hometown") return HOMETOWN_LABEL_RE;
    return HOME_LABEL_RE;
}

/** 匹配非 home 角色（工作/学校/籍贯）的地址渠道标签，用于避免 home 误用主地址渠道。 */
export function nonHomeAddressChannelPattern(): RegExp {
    return new RegExp(`${WORK_LABEL_RE.source}|${SCHOOL_LABEL_RE.source}|${HOMETOWN_LABEL_RE.source}`, "i");
}

/** 导出角色 → 地址渠道标签匹配器（导航保存按角色定位渠道）。 */
export function addressChannelPatternForRole(role: MapAddressRole): RegExp {
    return navRolePattern(role);
}

/**
 * 解析某位联系人在当前视角下的单人导航目标：
 * - 按 role 建立同源候选集：同角色的 address 渠道优先，其次同角色 structured 原文；
 * - 地址文本与经纬度必须来自同一来源；角色缺失时绝不用 anchor.primary 的城市/坐标兜底；
 * - 结构化详细 rawText（即使无坐标）也算 hasDetail；
 * - 仅省市区/城市中心时 `hasDetail=false`，由 UI 弹窗询问补充详细地址。
 */
export function resolvePersonNavigationTarget(
    anchor: MapPersonAnchor,
    perspective: MapPerspective,
): PersonNavigationTarget | null {
    if (!anchor) return null;
    const role: MapAddressRole = perspective === "smart" ? anchor.primary.role : perspective;
    const loc = anchor.allLocations.find((item) => item.role === role);
    const person = anchor.person;
    const channels = (person.channels ?? []).filter((channel) => channel.type === "address" && channel.value.trim());
    const pattern = navRolePattern(role);
    const roleChannel = channels.find((channel) => pattern.test(channel.label || ""))
        ?? channels.find((channel) => pattern.test(channel.value))
        ?? (role === "home" ? channels.find((channel) => channel.isPrimary && !nonHomeAddressChannelPattern().test(channel.label || "")) : undefined);
    const structured = role === "hometown" ? person.locations?.hometown : role === "home" ? person.locations?.resident : undefined;

    const channelAddress = roleChannel?.value?.trim() ?? "";
    const structuredAddress = structured?.rawText?.trim() ?? "";
    const legacyAddress = role === "home" && !channelAddress && !structuredAddress ? (person.address?.trim() ?? "") : "";
    const channelCoords = normalizePreciseCoords(roleChannel?.lng, roleChannel?.lat);
    const structuredCoords = normalizePreciseCoords(structured?.lng, structured?.lat);

    // 先分别判定两类来源是否详细，避免城市级渠道遮蔽同角色 structured 的详细地址/坐标。
    const channelDetailed = Boolean(channelCoords) || (Boolean(channelAddress) && !isRegionOnlyAddress(channelAddress, loc, structured));
    const structuredDetailed = Boolean(structuredCoords) || (Boolean(structuredAddress) && !isRegionOnlyAddress(structuredAddress, loc, structured));
    const legacyDetailed = Boolean(legacyAddress) && !isRegionOnlyAddress(legacyAddress, loc, structured);

    let address = "";
    let precise: { lng: number; lat: number } | null = null;
    let sourceChannel: typeof roleChannel | undefined;
    if (channelDetailed) {
        address = channelAddress;
        precise = channelCoords;
        sourceChannel = roleChannel;
    } else if (structuredDetailed) {
        address = structuredAddress;
        precise = structuredCoords;
    } else if (legacyDetailed) {
        address = legacyAddress;
    } else {
        // 两者都仅区域级（或无来源）：沿用渠道/结构化城市文本，坐标为空，进入补充弹窗。
        address = channelAddress || structuredAddress || legacyAddress || loc?.sourceText?.trim() || loc?.city || "";
        sourceChannel = channelAddress ? roleChannel : undefined;
    }

    const hasDetail = channelDetailed || structuredDetailed || legacyDetailed;
    const city = loc?.city
        || resolveChinaCity(address)?.cityName
        || structured?.cityName
        || parseChinaRegionFromText(address)?.cityName
        || "";
    return {
        address,
        ...(precise ? { lng: precise.lng, lat: precise.lat } : {}),
        hasDetail,
        role,
        roleLabel: NAV_ROLE_LABEL[role],
        ...(sourceChannel ? { channelId: sourceChannel.id } : {}),
        ...(city ? { city } : {}),
    };
}
