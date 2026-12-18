/**
 * 高德 JS API 2.0 在线底图纯函数层（P1）：
 * - 仅做本地数据 → 在线 marker 视图模型、主题 → 底图样式映射、结构化文案格式化；
 * - 不发起网络请求、不读取 Key、不包含任何高德 SDK/URL；
 * - 主城市仍严格沿用「1 人 = 1 主锚点」：每城一个 marker，不重复计人；
 * - 角色叠加层只在启用时输出；精确点只在 precise + 当前选中城市 + 已手动选点才输出
 *   （在线组件已按方案 A 不再传入精确点数据；纯函数能力保留给离线/单测）；
 * - 所有展示文案不含街道门牌/rawText/坐标数字，DOM 构建由组件用 textContent 安全写入；
 * - title / ariaLabel / 短标签 / 计数文案由 formatAmapOnlineMarkerText(model, tr) 按 i18n 生成。
 */
import type {
    CityPrecisePointGroup,
    MapAddressRole,
    MapCityCluster,
    MapPrivacyLevel,
    OfflineMapRoleOverlays,
} from "./offline-map.ts";
import {
    MAP_ROLE_ORDER,
    ROLE_LABELS,
    ROLE_SHORT_LABELS,
    normalizeMapPrivacyLevel,
} from "./offline-map.ts";

export const AMAP_ONLINE_DEFAULT_ZOOM = 4;
export const AMAP_ONLINE_DEFAULT_CENTER: readonly [number, number] = [104.2, 35.8];
export const AMAP_MARKER_ROLE_OFFSETS: Record<MapAddressRole, { offsetX: number; offsetY: number }> = {
    work: { offsetX: -22, offsetY: -24 },
    home: { offsetX: 22, offsetY: -24 },
    school: { offsetX: -22, offsetY: -46 },
    hometown: { offsetX: 22, offsetY: -46 },
};
export const AMAP_MARKER_PRECISE_OFFSET = { offsetX: 0, offsetY: 18 } as const;
export const AMAP_MARKER_Z_INDEX = {
    citySelected: 140,
    city: 130,
    precise: 125,
    role: 120,
} as const;

export type AmapOnlineTheme = "light" | "dark";

export type AmapOnlineFailureCode =
    | "network"
    | "timeout"
    | "key-type"
    | "security-code"
    | "domain"
    | "quota"
    | "load-failed"
    | "environment";

export interface AmapThemeSignals {
    htmlMode?: string | null;
    bodyMode?: string | null;
    htmlClass?: string | null;
    bodyClass?: string | null;
}

function hasDarkClass(value: string | null | undefined): boolean {
    return String(value ?? "")
        .split(/\s+/)
        .some((token) => token === "dark" || token === "theme--dark" || token === "body--dark");
}

/** 解析思源宿主主题信号：html/body 的 data-theme-mode 与暗色 class。 */
export function resolveAmapThemeMode(signals: AmapThemeSignals | null | undefined): AmapOnlineTheme {
    if (!signals) return "light";
    const htmlMode = String(signals.htmlMode ?? "").trim().toLowerCase();
    const bodyMode = String(signals.bodyMode ?? "").trim().toLowerCase();
    if (htmlMode === "dark" || bodyMode === "dark" || hasDarkClass(signals.htmlClass) || hasDarkClass(signals.bodyClass)) {
        return "dark";
    }
    return "light";
}

/** 高德 JS API 2.0 底图样式：浅色 normal / 深色 dark。 */
export function amapMapStyleForTheme(theme: AmapOnlineTheme): "amap://styles/normal" | "amap://styles/dark" {
    return theme === "dark" ? "amap://styles/dark" : "amap://styles/normal";
}

export interface AmapOnlineMarkerBase {
    id: string;
    kind: "city" | "role" | "precise";
    lng: number;
    lat: number;
    /** AMap.Pixel 像素偏移（与同坐标主 marker / 各角色分层，避免互相遮挡） */
    offsetX: number;
    offsetY: number;
    /** 图层叠放：选中城市 > 普通城市 > 精确点 > 角色叠加 */
    zIndex: number;
}

export interface AmapCityMarkerModel extends AmapOnlineMarkerBase {
    kind: "city";
    cityCode: string;
    city: string;
    count: number;
    selected: boolean;
    overdue: boolean;
    overdueCount: number;
}

export interface AmapRoleMarkerModel extends AmapOnlineMarkerBase {
    kind: "role";
    role: MapAddressRole;
    city: string;
    cityCode: string;
    count: number;
}

export interface AmapPrecisePersonModel {
    name: string;
    role: "home" | "work";
}

export interface AmapPreciseMarkerModel extends AmapOnlineMarkerBase {
    kind: "precise";
    roles: ("home" | "work")[];
    personCount: number;
    pointCount: number;
    people: AmapPrecisePersonModel[];
}

export type AmapOnlineMarkerModel = AmapCityMarkerModel | AmapRoleMarkerModel | AmapPreciseMarkerModel;

export interface AmapOnlineMarkerText {
    title: string;
    ariaLabel: string;
    shortLabel: string;
    countLabel: string;
}

export type AmapMarkerTranslate = (
    key: string,
    fallback: string,
    values?: Record<string, string | number>,
) => string;

const ROLE_KEY_SUFFIX: Record<MapAddressRole, string> = {
    work: "Work",
    home: "Home",
    school: "School",
    hometown: "Hometown",
};

export interface BuildAmapOnlineMarkersInput {
    clusters: readonly MapCityCluster[];
    selectedCityCode?: string;
    roleOverlays?: OfflineMapRoleOverlays | null;
    enabledRoles?: readonly MapAddressRole[];
    privacyLevel?: MapPrivacyLevel;
    /** 当前抽屉/选中城市编码；精确点必须与 selectedCityCode 一致且 privacyLevel=precise 才输出 */
    preciseCityCode?: string;
    preciseGroups?: readonly CityPrecisePointGroup[];
}

function finiteCoords(lng: number, lat: number): boolean {
    return Number.isFinite(lng) && Number.isFinite(lat);
}

/**
 * 构建在线地图标记模型（只输出结构化字段，不内嵌中文文案）：
 * - 主城市：只取国内集群，每城 1 个 marker（沿用 summary 的 1 人 1 锚点结果）；
 * - 角色叠加：只有 enabledRoles 包含的角色才输出，颜色/计数沿用离线叠加层；
 * - 精确点：仅 privacyLevel === "precise"、selectedCityCode === preciseCityCode、
 *   且 group.key 属于该城已手动选点组时输出；在线组件按方案 A 不再传入精确点数据。
 */
export function buildAmapOnlineMarkers(input: BuildAmapOnlineMarkersInput): AmapOnlineMarkerModel[] {
    const markers: AmapOnlineMarkerModel[] = [];
    const selectedCityCode = String(input.selectedCityCode ?? "").trim();

    // 1) 城市主气泡：1 城 = 1 marker，海外沿用现有海外按钮不画在线 marker
    const citySeen = new Set<string>();
    for (const cluster of input.clusters ?? []) {
        if (!cluster || cluster.isOverseas) continue;
        if (!finiteCoords(cluster.lng, cluster.lat)) continue;
        const cityCode = String(cluster.cityCode || cluster.city || "").trim();
        if (!cityCode || citySeen.has(cityCode)) continue;
        citySeen.add(cityCode);
        const selected = Boolean(selectedCityCode && cityCode === selectedCityCode);
        const overdue = cluster.overdueCount > 0;
        markers.push({
            id: `city:${cityCode}`,
            kind: "city",
            cityCode,
            city: String(cluster.city ?? "").trim(),
            count: cluster.totalCount,
            selected,
            overdue,
            overdueCount: cluster.overdueCount,
            lng: cluster.lng,
            lat: cluster.lat,
            offsetX: 0,
            offsetY: 0,
            zIndex: selected ? AMAP_MARKER_Z_INDEX.citySelected : AMAP_MARKER_Z_INDEX.city,
        });
    }

    // 2) 叠加角色图层：默认全关，只输出启用角色；不改变主城市 marker 数量/人数
    const enabled = new Set<MapAddressRole>(
        (input.enabledRoles ?? []).filter((role): role is MapAddressRole => MAP_ROLE_ORDER.includes(role)),
    );
    if (input.roleOverlays && enabled.size > 0) {
        for (const role of MAP_ROLE_ORDER) {
            if (!enabled.has(role)) continue;
            const layer = input.roleOverlays.byRole?.[role];
            if (!layer) continue;
            const seenCities = new Set<string>();
            for (const marker of layer.markers ?? []) {
                if (!marker || marker.isOverseas) continue;
                if (!finiteCoords(marker.lng, marker.lat)) continue;
                const cityCode = String(marker.cityCode || marker.city || "").trim();
                if (!cityCode || seenCities.has(cityCode)) continue;
                seenCities.add(cityCode);
                const roleOffset = AMAP_MARKER_ROLE_OFFSETS[role];
                markers.push({
                    id: `role:${role}:${cityCode}`,
                    kind: "role",
                    role,
                    city: String(marker.city ?? "").trim(),
                    cityCode,
                    count: marker.count,
                    lng: marker.lng,
                    lat: marker.lat,
                    offsetX: roleOffset.offsetX,
                    offsetY: roleOffset.offsetY,
                    zIndex: AMAP_MARKER_Z_INDEX.role,
                });
            }
        }
    }

    // 3) 同城精确点：仅精确模式 + 当前城市匹配 + 已手动选点组
    const level = normalizeMapPrivacyLevel(input.privacyLevel);
    const preciseCityCode = String(input.preciseCityCode ?? "").trim();
    const preciseAllowed = level === "precise"
        && Boolean(selectedCityCode)
        && Boolean(preciseCityCode)
        && preciseCityCode === selectedCityCode;
    if (preciseAllowed) {
        const expectedPrefix = `${selectedCityCode}:`;
        for (const group of input.preciseGroups ?? []) {
            if (!group || !finiteCoords(group.lng, group.lat)) continue;
            if (!String(group.key ?? "").startsWith(expectedPrefix)) continue;
            const roles = (group.roles ?? []).filter((role): role is "home" | "work" => role === "home" || role === "work");
            if (roles.length === 0) continue;
            const people: AmapPrecisePersonModel[] = (group.people ?? []).map((point) => ({
                name: String(point.name ?? "").trim(),
                role: point.role,
            }));
            markers.push({
                id: `precise:${group.key}`,
                kind: "precise",
                roles,
                personCount: group.personCount,
                pointCount: group.count,
                people,
                lng: group.lng,
                lat: group.lat,
                offsetX: AMAP_MARKER_PRECISE_OFFSET.offsetX,
                offsetY: AMAP_MARKER_PRECISE_OFFSET.offsetY,
                zIndex: AMAP_MARKER_Z_INDEX.precise,
            });
        }
    }

    return markers;
}

/**
 * 按 i18n 字典生成在线 marker 的 title / ariaLabel / 短标签 / 计数文案；
 * 域层保持纯函数：调用方传入 tr(key, fallback, values)。
 */
export function formatAmapOnlineMarkerText(
    model: AmapOnlineMarkerModel,
    tr: AmapMarkerTranslate,
): AmapOnlineMarkerText {
    const roleLabel = (role: MapAddressRole): string =>
        tr(`offlineMapRole${ROLE_KEY_SUFFIX[role] ?? "Work"}`, ROLE_LABELS[role] ?? role);
    const roleShortLabel = (role: MapAddressRole): string =>
        tr(`offlineMapRoleShort${ROLE_KEY_SUFFIX[role] ?? "Work"}`, ROLE_SHORT_LABELS[role] ?? role);

    if (model.kind === "city") {
        const overdueTitle = model.overdue
            ? tr("amapOnlineMarkerOverdueTitle", " · 其中 {count} 位 60 天+未联", { count: model.overdueCount })
            : "";
        const overdueAria = model.overdue
            ? tr("amapOnlineMarkerOverdueAria", "，其中 {count} 位 60 天+未联", { count: model.overdueCount })
            : "";
        const selectedTitle = model.selected
            ? tr("amapOnlineMarkerSelectedTitle", "（已选中）")
            : "";
        const selectedAria = model.selected
            ? tr("amapOnlineMarkerSelectedAria", "，当前已选中")
            : "";
        return {
            title: tr("amapOnlineCityMarkerTitle", "{city} · {count} 位联系人", {
                city: model.city,
                count: model.count,
            }) + overdueTitle + selectedTitle,
            ariaLabel: tr("amapOnlineCityMarkerAria", "{city} {count} 位联系人", {
                city: model.city,
                count: model.count,
            }) + overdueAria + selectedAria + tr("amapOnlineCityMarkerActionAria", "；点击选中该城"),
            shortLabel: "",
            countLabel: String(model.count),
        };
    }

    if (model.kind === "role") {
        const label = roleLabel(model.role);
        return {
            title: tr("amapOnlineRoleMarkerTitle", "{role}叠加图层 · {city} · {count} 人（不改变主气泡人数）", {
                role: label,
                city: model.city,
                count: model.count,
            }),
            ariaLabel: tr("amapOnlineRoleMarkerAria", "{role}叠加图层，{city}，{count} 人；不改变主气泡人数", {
                role: label,
                city: model.city,
                count: model.count,
            }),
            shortLabel: `${roleShortLabel(model.role)}${model.count}`,
            countLabel: String(model.count),
        };
    }

    const rolesText = model.roles.map(roleLabel).join(" / ");
    const peopleText = model.people
        .map((point) => tr("offlineMapPrecisePersonItem", "{name}（{role}）", {
            name: point.name,
            role: roleLabel(point.role),
        }))
        .join(tr("offlineMapListSeparator", "、"));
    const baseTitle = tr("amapOnlinePreciseMarkerTitle", "{roles} · {persons} 人 / {points} 点（仅本机精确点）", {
        roles: rolesText,
        persons: model.personCount,
        points: model.pointCount,
    });
    const title = baseTitle + (peopleText ? tr("amapOnlinePrecisePeople", " · {people}", { people: peopleText }) : "");
    return {
        title,
        ariaLabel: title,
        shortLabel: "",
        countLabel: tr("offlineMapPrecisePointCount", "{count}人", { count: model.personCount }),
    };
}
