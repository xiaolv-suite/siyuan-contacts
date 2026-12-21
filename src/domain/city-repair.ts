/**
 * 住址城市误判自查（纯函数域模型）：
 * 只读比较「已存结构化常住地城市」与「按新结构解析规则重算 rawText 的结果」，
 * 产出待确认候选；只有用户确认后才由服务层写回，绝不自动覆盖。
 */
import {
    normalizeChinaCityName,
    normalizeContactLocation,
    normalizeContactLocations,
    parseChinaRegionFromText,
    resolveChinaCity,
    type ContactLocation,
    type ContactLocations,
} from "./china-regions.ts";

export interface CityRepairPerson {
    docId: string;
    itemId?: string;
    name: string;
    locations?: ContactLocations;
}

export interface CityRepairCandidate {
    docId: string;
    itemId?: string;
    name: string;
    rawText: string;
    storedProvince?: string;
    storedCity: string;
    storedDistrict?: string;
    storedCityCode?: string;
    reparsedProvince?: string;
    reparsedCity?: string;
    reparsedDistrict?: string;
    reparsedCityCode?: string;
    reason: "mismatch" | "unresolved";
    /** 用户确认后的三个可选动作：采用新识别（仅 mismatch）/ 清空城市只留地址 / 用 RegionPicker 重选。 */
    adoptedResident?: ContactLocation;
    clearedResident: ContactLocation;
    suggestedAction: "adopt" | "clear";
}

function canonicalStoredCity(loc: ContactLocation): { city: string; code?: string } {
    const resolved = resolveChinaCity(loc.cityCode || loc.cityName);
    const city = resolved?.canonicalCity || normalizeChinaCityName(loc.cityName) || loc.cityName?.trim() || "";
    return { city, code: resolved?.cityCode ?? (loc.cityCode?.trim() || undefined) };
}

/** 只读扫描：找出已存常住地城市与新解析结果不一致或已不能确定的记录。 */
export function scanCityRepairCandidates(people: readonly CityRepairPerson[]): CityRepairCandidate[] {
    const out: CityRepairCandidate[] = [];
    for (const person of people) {
        if (!person?.docId) continue;
        const resident = person.locations?.resident;
        if (!resident) continue;
        const rawText = resident.rawText?.trim() || "";
        if (!rawText) continue; // 无原始地址文本（标准选择器/高德直选）不在此自查范围
        const stored = canonicalStoredCity(resident);
        if (!stored.city) continue;
        const reparsed = parseChinaRegionFromText(rawText, "resident");
        const reparsedResolved = reparsed?.cityCode || reparsed?.cityName
            ? resolveChinaCity(reparsed.cityCode || reparsed.cityName)
            : null;
        const reparsedCity = reparsedResolved?.canonicalCity || (reparsed?.cityName ? normalizeChinaCityName(reparsed.cityName) || reparsed.cityName : "");
        if (reparsedCity && stored.city) {
            const sameCode = Boolean(stored.code && reparsedResolved && stored.code === reparsedResolved.cityCode);
            const sameName = reparsedCity === stored.city;
            if (sameCode || sameName) continue; // 新旧一致，无需处理
        }
        const coords = typeof resident.lng === "number" && Number.isFinite(resident.lng) && typeof resident.lat === "number" && Number.isFinite(resident.lat)
            ? { lng: resident.lng, lat: resident.lat }
            : {};
        const clearedResident = normalizeContactLocation({ kind: "resident", rawText, ...coords }, "resident")!;
        const adoptedResident = reparsedResolved && reparsedCity
            ? normalizeContactLocation({
                kind: "resident",
                provinceCode: reparsed?.provinceCode ?? reparsedResolved.provinceCode,
                provinceName: reparsed?.provinceName ?? reparsedResolved.provinceName,
                cityCode: reparsedResolved.cityCode,
                cityName: reparsedResolved.cityName,
                ...(reparsed?.districtCode ? { districtCode: reparsed.districtCode } : {}),
                ...(reparsed?.districtName ? { districtName: reparsed.districtName } : {}),
                rawText,
                ...coords,
            }, "resident")
            : undefined;
        out.push({
            docId: person.docId,
            ...(person.itemId ? { itemId: person.itemId } : {}),
            name: person.name || person.docId,
            rawText,
            ...(resident.provinceName ? { storedProvince: resident.provinceName } : {}),
            storedCity: resident.cityName || titleCityOf(stored.city),
            ...(resident.districtName ? { storedDistrict: resident.districtName } : {}),
            ...(stored.code ? { storedCityCode: stored.code } : {}),
            ...(reparsed?.provinceName ? { reparsedProvince: reparsed.provinceName } : {}),
            ...(reparsedCity ? { reparsedCity } : {}),
            ...(reparsed?.districtName ? { reparsedDistrict: reparsed.districtName } : {}),
            ...(reparsedResolved ? { reparsedCityCode: reparsedResolved.cityCode } : {}),
            reason: adoptedResident ? "mismatch" : "unresolved",
            ...(adoptedResident ? { adoptedResident } : {}),
            clearedResident,
            suggestedAction: adoptedResident ? "adopt" : "clear",
        });
    }
    return out;
}

function titleCityOf(city: string): string {
    return city ? `${city}市` : "";
}

export type CityRepairApplyAction = "adopt" | "clear" | "repick";

/**
 * 由当前 locations、候选与用户确认的动作生成下一份 locations。
 * - adopt: 采用新解析的城市（仅 mismatch 可用；unresolved 时退化为 clear）
 * - clear: 清空省市区字段，保留地址文本与坐标
 * - repick: 使用用户在 RegionPicker 中重选的结构化位置（保留原 rawText 作为地址备注）
 */
export function buildCityRepairLocations(
    current: ContactLocations,
    candidate: Pick<CityRepairCandidate, "rawText" | "adoptedResident" | "clearedResident">,
    action: CityRepairApplyAction,
    repicked?: ContactLocation,
): ContactLocations {
    const base = normalizeContactLocations(current);
    let resident: ContactLocation | undefined;
    if (action === "repick") {
        if (!repicked) return base;
        const merged = normalizeContactLocation({
            ...repicked,
            kind: "resident",
            rawText: repicked.rawText?.trim() || candidate.rawText,
        }, "resident");
        if (!merged) return base;
        resident = merged;
    } else if (action === "adopt" && candidate.adoptedResident) {
        resident = normalizeContactLocation(candidate.adoptedResident, "resident");
    } else {
        resident = normalizeContactLocation(candidate.clearedResident, "resident");
    }
    if (!resident) return base;
    return { ...base, resident };
}

/** 确认写回前的基线校验：原记录仍与扫描时一致才允许写。 */
export function cityRepairBaselineMatches(
    current: ContactLocations | undefined,
    candidate: Pick<CityRepairCandidate, "docId" | "rawText" | "storedCity" | "storedCityCode">,
): boolean {
    const resident = current?.resident;
    if (!resident) return false;
    const rawText = resident.rawText?.trim() || "";
    if (rawText !== candidate.rawText) return false;
    const stored = canonicalStoredCity(resident);
    if (!stored.city) return false;
    if (candidate.storedCityCode && stored.code) return stored.code === candidate.storedCityCode;
    return stored.city === (normalizeChinaCityName(candidate.storedCity) || candidate.storedCity) || resident.cityName === candidate.storedCity;
}
