/**
 * 住址城市自查确认写回服务（低频分包使用）：
 * 先只读扫描候选；用户逐条/批量确认后才写入；写前核对基线、写后回读校验，不自动覆盖或重试未知结果。
 */
import { flushBlockIndex, setBlockAttrs } from "../api/blocks";
import { queryBlockIal, sqlCoalescer } from "../api/sql-coalescer";
import { withStoreLock } from "../data/storage";
import {
    LOCATIONS_ATTR,
    LEGACY_LOCATIONS_ATTR,
    normalizeContactLocations,
    parseContactLocationsAttr,
    serializeContactLocationsAttr,
    type ContactLocation,
    type ContactLocations,
} from "../domain/china-regions";
import {
    buildCityRepairLocations,
    cityRepairBaselineMatches,
    scanCityRepairCandidates,
    type CityRepairApplyAction,
    type CityRepairCandidate,
} from "../domain/city-repair";
import type { ContactsSettings } from "../domain/model";
import { organizationIalAttributes } from "../domain/organization-operations";
import { emitDataChanged } from "../libs/data-events";
import { syncPersonProfileDocSection } from "./doc-section";
import { getRoster, invalidateRoster } from "./roster";

const DOC_ID_RE = /^\d{14}-[0-9a-z]{7}$/;

async function readLocationsFromIal(docId: string): Promise<ContactLocations> {
    await flushBlockIndex();
    const ial = await queryBlockIal(docId);
    if (!ial) return {};
    let raw: string | undefined;
    try {
        const attrs = organizationIalAttributes(ial);
        raw = attrs[LOCATIONS_ATTR] || attrs[LEGACY_LOCATIONS_ATTR];
    } catch {
        const m = ial.match(/(?:custom-lv-locations|custom-lvct-locations)="([^"]*)"/);
        if (m) raw = m[1];
    }
    return parseContactLocationsAttr(raw);
}

/** 只读扫描当前名册，返回已存常住地城市与新结构解析不一致/未确定的候选（不写任何数据）。 */
export async function loadCityRepairCandidates(settings: ContactsSettings): Promise<CityRepairCandidate[]> {
    const roster = await getRoster(settings);
    return scanCityRepairCandidates(roster.map((p) => ({
        docId: p.docId,
        itemId: p.itemId,
        name: p.name,
        locations: p.locations,
    })));
}

export interface CityRepairApplyResult {
    docId: string;
    name: string;
    status: "applied" | "stale" | "failed" | "unknown";
    message?: string;
}

export async function applyCityRepairChange(
    plugin: unknown,
    settings: ContactsSettings,
    candidate: CityRepairCandidate,
    action: CityRepairApplyAction,
    repicked?: ContactLocation,
): Promise<CityRepairApplyResult> {
    if (!DOC_ID_RE.test(candidate.docId)) {
        return { docId: candidate.docId, name: candidate.name, status: "failed", message: "人物文档 ID 无效" };
    }
    return withStoreLock(`person-locations:${candidate.docId}`, async (): Promise<CityRepairApplyResult> => {
        const current = await readLocationsFromIal(candidate.docId);
        if (!cityRepairBaselineMatches(current, candidate)) {
            return { docId: candidate.docId, name: candidate.name, status: "stale", message: "记录已变化，未写入；请重新扫描后再确认" };
        }
        const next = buildCityRepairLocations(current, candidate, action, repicked);
        const serialized = serializeContactLocationsAttr(next);
        try {
            await setBlockAttrs(candidate.docId, { [LOCATIONS_ATTR]: serialized });
        } catch {
            return { docId: candidate.docId, name: candidate.name, status: "unknown", message: "保存请求结果未知；请重新扫描核实原记录，未自动重试" };
        }
        sqlCoalescer.clearCache(candidate.docId);
        await flushBlockIndex();
        invalidateRoster();
        let verified: ContactLocations;
        try {
            verified = await readLocationsFromIal(candidate.docId);
        } catch {
            return { docId: candidate.docId, name: candidate.name, status: "unknown", message: "保存已被接受，但回读失败；请重新扫描核实" };
        }
        const expectedJson = JSON.stringify(normalizeContactLocations(next));
        const actualJson = JSON.stringify(normalizeContactLocations(verified));
        if (expectedJson !== actualJson) {
            return { docId: candidate.docId, name: candidate.name, status: "failed", message: "保存已接受，但回读内容与预期不一致" };
        }
        try {
            const roster = await getRoster(settings);
            const person = roster.find((p) => p.docId === candidate.docId);
            if (person) {
                await syncPersonProfileDocSection({ ...person, locations: normalizeContactLocations(next) }, { plugin: plugin as never });
            }
        } catch {
            /* 基本档案正文同步失败不改变 IAL 已核实结果 */
        }
        emitDataChanged({ topics: ["people"], docIds: [candidate.docId] });
        return { docId: candidate.docId, name: candidate.name, status: "applied" };
    }).catch((err): CityRepairApplyResult => ({
        docId: candidate.docId,
        name: candidate.name,
        status: "failed",
        message: err instanceof Error ? err.message : String(err),
    }));
}
