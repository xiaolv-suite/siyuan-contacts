import type { Plugin } from "siyuan";
import { renderView } from "../api/av";
import { rosterFromRender } from "../domain/roster";
import { countOrgMarkers, findOrgLinkBlocks, scanOrganizations } from "./org";
import { loadJsonStrict } from "../data/storage";
import { INTERACTION_STORAGE_KEY } from "../data/interactions";
import { FOLLOW_UP_STORAGE_KEY } from "../data/followups";
import { ORG_MEMBERSHIP_STORAGE_KEY } from "../data/org-membership";
import { SELF_IDENTITY_STORAGE_KEY } from "../data/self-identity";
import { CADENCE_STORAGE_KEY } from "../data/cadences";
import { REMINDER_DISMISSALS_STORAGE_KEY } from "../data/reminder-dismissals";
import { REGISTRY_STORAGE_KEY } from "../data/registry";
import { TEMPLATES_STORAGE_KEY } from "../data/templates";
import { EXCHANGE_STORAGE_KEY } from "../data/exchanges";
import { PERSON_ALIAS_STORAGE_KEY } from "../data/person-aliases";
import { ORGANIZATION_PROFILES_STORAGE_KEY } from "../data/organization-profiles";
import { RELATIONSHIP_LABEL_STORAGE_KEY } from "../data/person-relationship-labels";
import { TOPICS_STORAGE_KEY } from "../data/topics";
import { GIFT_IDEAS_STORAGE_KEY } from "../data/gift-ideas";
import { OCCASIONS_STORAGE_KEY } from "../data/occasions";
import { ANNIVERSARIES_STORAGE_KEY } from "../data/anniversaries";
import { PERSON_PROMISES_STORAGE_KEY } from "../data/promises";
import { PERSON_KINSHIP_STORAGE_KEY } from "../data/kinship";
import { PERSON_PROJECTS_STORAGE_KEY } from "../data/projects";
import { ITINERARIES_STORAGE_KEY } from "../data/itineraries";
import { PERSON_SCRATCHPAD_STORAGE_KEY } from "../data/person-scratchpad";
import { PERSON_SOCIAL_PREFERENCES_STORAGE_KEY } from "../data/social-preferences";
import { PERSON_LIFECYCLE_STORAGE_KEY } from "../data/lifecycle-stage";
import { PERSON_ORIGIN_STORAGE_KEY } from "../data/person-origins";
import { RELATION_META_STORAGE_KEY } from "../domain/relation-meta";
import { SECTION_HASHES_STORAGE_KEY } from "../data/section-hashes";
import { normalizeCadenceMapForWrite } from "../domain/cadence";
import { normalizeDismissalStoreForWrite } from "../domain/reminder-dismissals";
import { normalizeRegistryStoreForWrite } from "../domain/registry";
import { normalizeTemplatesForWrite } from "../domain/interaction-templates";
import { parseExchangeStore } from "../domain/exchanges";
import { parsePersonAliasStore } from "../domain/person-aliases";
import { validateOrganizationProfile } from "../domain/organization-profile";
import { parsePersonRelationshipLabelStore } from "../domain/person-relationship-labels";
import { normalizeTopicStoreForWrite } from "../domain/topics";
import { normalizeGiftIdeaStoreForWrite } from "../domain/gift-ideas";
import { normalizeOccasionStoreForWrite } from "../domain/occasion-cluster";
import { normalizeAnniversaryStoreForWrite } from "../domain/anniversaries";
import { normalizePromisesStoreForWrite } from "../domain/promises";
import { normalizeKinshipStoreForWrite } from "../domain/kinship";
import { normalizePersonProjectsStoreForWrite } from "../domain/projects";
import { normalizeItineraryStoreForWrite } from "../domain/itineraries";
import { normalizeScratchpadStoreForWrite } from "../domain/person-scratchpad";
import { normalizeSocialPreferencesStoreForWrite } from "../domain/social-preferences";
import { normalizeLifecycleStoreForWrite } from "../domain/lifecycle-stage";
import { normalizePersonOriginStoreForWrite } from "../domain/person-origin";
import { normalizeRelationEdgeMetaStoreForWrite } from "../domain/relation-meta";
import { scanCityRepairCandidates } from "../domain/city-repair";
import { listPendingManagedSections } from "./managed-section-review";
import { previewOrganizationProjections } from "./org-projections";
import {
    buildHealthAuditReport,
    decodeAuditFollowUps,
    decodeAuditInteractions,
    decodeAuditOrganizationMembers,
    decodeAuditSelfIdentity,
    HealthAuditJsonError,
    runFollowUpAudit,
    runInteractionAudit,
    runOrganizationMemberAudit,
    runRosterAudit,
    runSelfIdentityAudit,
    runOrgHealthAudit,
} from "../domain/health-audit";
import type { AuditIssue, AuditModuleKey, AuditModuleResult, AuditReadStatus, HealthAuditReport } from "../domain/health-audit";
import type { ContactsSettings } from "../domain/model";
import { findDuplicatePairs } from "../domain/duplicate-check";
import { validateFieldMap } from "../domain/fields";
import { withTimeout } from "../shared/async";

export const HEALTH_AUDIT_MODULES: readonly AuditModuleKey[] = ["roster", "interactions", "followUps", "organizationMembers", "selfIdentity"];
const MODULE_LABELS: Record<AuditModuleKey, string> = { roster: "名册", interactions: "互动", followUps: "跟进", organizationMembers: "组织成员", selfIdentity: "本人身份" };

/** 覆盖迁移包全部 26 项自管 JSON 存储（顺序与 MIGRATION_COVERAGE included 项一致）。 */
export type StorageAuditKey =
    | "interactions" | "followUps" | "cadences" | "reminderDismissals" | "registry" | "templates"
    | "exchanges" | "aliases" | "selfIdentity" | "orgMemberships" | "organizationProfiles"
    | "relationshipLabels" | "topics" | "giftIdeas" | "occasions" | "anniversaries" | "promises"
    | "kinships" | "projects" | "itineraries" | "scratchpads" | "socialPreferences"
    | "lifecycleStage" | "personOrigins" | "relationEdgeMeta" | "sectionHashes";

export interface StorageAuditCheck {
    key: StorageAuditKey;
    /** 面向用户的中文标签（不暴露内部文件名/技术字段）。 */
    label: string;
    /** 仅用于诊断与测试断言；UI 主列表不直接展示内部文件名。 */
    file: string;
    state: "success" | "failed" | "unknown";
    readStatus: AuditReadStatus;
    count: number | null;
    message?: string;
    stale?: boolean;
}

export type SystemAuditKey = "anchors" | "fields" | "city" | "organizationProjections" | "managedSections";

export interface SystemAuditCheck {
    key: SystemAuditKey;
    label: string;
    state: "success" | "failed" | "unknown";
    issueCount: number;
    message?: string;
}

export interface HealthAuditReportWithCoverage extends HealthAuditReport {
    storageChecks: StorageAuditCheck[];
    systemChecks: SystemAuditCheck[];
}

export function isHealthAuditReportWithCoverage(value: unknown): value is HealthAuditReportWithCoverage {
    if (typeof value !== "object" || value === null) return false;
    const candidate = value as Partial<HealthAuditReportWithCoverage>;
    return Array.isArray(candidate.storageChecks) && Array.isArray(candidate.systemChecks);
}

interface StorageAuditSpec {
    key: StorageAuditKey;
    label: string;
    file: string;
    /** 复用既有 5 模块结果（避免重复读取同一文件）。 */
    module?: AuditModuleKey;
    /** 校验并返回条目数；未提供时由 module 结果映射。 */
    count?: (raw: Record<string, unknown>) => number;
}

function sumRecordArrays(value: unknown): number {
    if (!value || typeof value !== "object" || Array.isArray(value)) return 0;
    return Object.values(value as Record<string, unknown>).reduce<number>(
        (total, list) => total + (Array.isArray(list) ? list.length : 0),
        0,
    );
}

function expectObject(value: unknown, label: string): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label}格式无效`);
    return value as Record<string, unknown>;
}

function expectSchemaOne(raw: Record<string, unknown>, label: string): Record<string, unknown> {
    if (raw.schemaVersion !== 1) throw new Error(`${label}版本不兼容`);
    return raw;
}

const STORAGE_AUDIT_SPECS: readonly StorageAuditSpec[] = [
    { key: "interactions", label: "互动记录", file: INTERACTION_STORAGE_KEY, module: "interactions" },
    { key: "followUps", label: "跟进计划", file: FOLLOW_UP_STORAGE_KEY, module: "followUps" },
    {
        key: "cadences", label: "联系节奏", file: CADENCE_STORAGE_KEY,
        count: (raw) => Object.keys(normalizeCadenceMapForWrite(raw)).length,
    },
    {
        key: "reminderDismissals", label: "暂缓的提醒", file: REMINDER_DISMISSALS_STORAGE_KEY,
        count: (raw) => normalizeDismissalStoreForWrite(raw).dismissals.length,
    },
    {
        key: "registry", label: "联系人纳入索引", file: REGISTRY_STORAGE_KEY,
        count: (raw) => Object.keys(normalizeRegistryStoreForWrite(raw).registeredAt).length,
    },
    {
        key: "templates", label: "互动模板", file: TEMPLATES_STORAGE_KEY,
        count: (raw) => {
            const store = expectSchemaOne(raw, "互动模板");
            if (!Array.isArray(store.templates)) throw new Error("互动模板缺少模板列表");
            return normalizeTemplatesForWrite(store.templates).length;
        },
    },
    {
        key: "exchanges", label: "往来账本", file: EXCHANGE_STORAGE_KEY,
        count: (raw) => parseExchangeStore(raw).records.length,
    },
    {
        key: "aliases", label: "人物别名", file: PERSON_ALIAS_STORAGE_KEY,
        count: (raw) => parsePersonAliasStore(raw).aliases.length,
    },
    { key: "selfIdentity", label: "本人身份", file: SELF_IDENTITY_STORAGE_KEY, module: "selfIdentity" },
    { key: "orgMemberships", label: "组织成员", file: ORG_MEMBERSHIP_STORAGE_KEY, module: "organizationMembers" },
    {
        key: "organizationProfiles", label: "组织资料", file: ORGANIZATION_PROFILES_STORAGE_KEY,
        count: (raw) => {
            const store = expectSchemaOne(raw, "组织资料");
            const profiles = expectObject(store.profiles, "组织资料");
            for (const [docId, profile] of Object.entries(profiles)) {
                const checked = validateOrganizationProfile(profile as never);
                if (!checked.valid) throw new Error(`组织资料 ${docId} 校验失败`);
            }
            return Object.keys(profiles).length;
        },
    },
    {
        key: "relationshipLabels", label: "与我的关系", file: RELATIONSHIP_LABEL_STORAGE_KEY,
        count: (raw) => parsePersonRelationshipLabelStore(raw).labels.length,
    },
    {
        key: "topics", label: "谈资备忘", file: TOPICS_STORAGE_KEY,
        count: (raw) => sumRecordArrays(normalizeTopicStoreForWrite(raw).topics),
    },
    {
        key: "giftIdeas", label: "礼物与偏好", file: GIFT_IDEAS_STORAGE_KEY,
        count: (raw) => sumRecordArrays(normalizeGiftIdeaStoreForWrite(raw).ideas),
    },
    {
        key: "occasions", label: "活动记录", file: OCCASIONS_STORAGE_KEY,
        count: (raw) => normalizeOccasionStoreForWrite(raw).occasions.length,
    },
    {
        key: "anniversaries", label: "重要日子", file: ANNIVERSARIES_STORAGE_KEY,
        count: (raw) => sumRecordArrays(normalizeAnniversaryStoreForWrite(raw).anniversaries),
    },
    {
        key: "promises", label: "承诺约定", file: PERSON_PROMISES_STORAGE_KEY,
        count: (raw) => sumRecordArrays(normalizePromisesStoreForWrite(raw).promises),
    },
    {
        key: "kinships", label: "亲属谱系", file: PERSON_KINSHIP_STORAGE_KEY,
        count: (raw) => sumRecordArrays(normalizeKinshipStoreForWrite(raw).kinships),
    },
    {
        key: "projects", label: "协作项目", file: PERSON_PROJECTS_STORAGE_KEY,
        count: (raw) => sumRecordArrays(normalizePersonProjectsStoreForWrite(raw).projects),
    },
    {
        key: "itineraries", label: "会客行程", file: ITINERARIES_STORAGE_KEY,
        count: (raw) => sumRecordArrays(normalizeItineraryStoreForWrite(raw).itineraries),
    },
    {
        key: "scratchpads", label: "闪念便签", file: PERSON_SCRATCHPAD_STORAGE_KEY,
        count: (raw) => sumRecordArrays(normalizeScratchpadStoreForWrite(raw).notes),
    },
    {
        key: "socialPreferences", label: "社交偏好与忌口", file: PERSON_SOCIAL_PREFERENCES_STORAGE_KEY,
        count: (raw) => sumRecordArrays(normalizeSocialPreferencesStoreForWrite(raw).preferences),
    },
    {
        key: "lifecycleStage", label: "交往阶段", file: PERSON_LIFECYCLE_STORAGE_KEY,
        count: (raw) => Object.keys(normalizeLifecycleStoreForWrite(raw).records).length,
    },
    {
        key: "personOrigins", label: "初识来源", file: PERSON_ORIGIN_STORAGE_KEY,
        count: (raw) => Object.keys(normalizePersonOriginStoreForWrite(raw).origins).length,
    },
    {
        key: "relationEdgeMeta", label: "关系补充信息", file: RELATION_META_STORAGE_KEY,
        count: (raw) => Object.keys(normalizeRelationEdgeMetaStoreForWrite(raw).edges).length,
    },
    {
        key: "sectionHashes", label: "固定段落保护基线", file: SECTION_HASHES_STORAGE_KEY,
        count: (raw) => {
            const store = expectSchemaOne(raw, "固定段落保护基线");
            return Object.keys(expectObject(store.hashes, "固定段落保护基线")).length;
        },
    },
];

export const HEALTH_AUDIT_STORAGE_MODULES: readonly StorageAuditKey[] = STORAGE_AUDIT_SPECS.map((spec) => spec.key);
const STORAGE_SPEC_BY_KEY = new Map(STORAGE_AUDIT_SPECS.map((spec) => [spec.key, spec] as const));

export interface HealthAuditRunOptions {
    modules?: readonly AuditModuleKey[];
    storageKeys?: readonly StorageAuditKey[];
    previous?: HealthAuditReport;
    timeoutMs?: number;
}

function unknownStorageCheck(spec: StorageAuditSpec): StorageAuditCheck {
    return {
        key: spec.key,
        label: spec.label,
        file: spec.file,
        state: "unknown",
        readStatus: "unverified",
        count: null,
        message: "本项尚未读取核实",
    };
}

function storageCheckFromModule(spec: StorageAuditSpec, moduleResult: AuditModuleResult): StorageAuditCheck {
    return {
        key: spec.key,
        label: spec.label,
        file: spec.file,
        state: moduleResult.state,
        readStatus: moduleResult.readStatus,
        count: moduleResult.count,
        ...(moduleResult.message ? { message: moduleResult.message } : {}),
        ...(moduleResult.stale ? { stale: true } : {}),
    };
}

function storageReadFailure(spec: StorageAuditSpec, error: unknown): StorageAuditCheck {
    let state: StorageAuditCheck["state"] = "failed";
    let readStatus: AuditReadStatus = "read_failed";
    const seen = new Set<unknown>();
    let cause = error;
    while (cause instanceof Error && !seen.has(cause)) {
        seen.add(cause);
        const kind = "kind" in cause ? (cause as { kind?: unknown }).kind : undefined;
        if (kind === "timeout" || cause.name === "AsyncTimeoutError") {
            state = "unknown";
            readStatus = "timed_out";
            break;
        }
        if (kind === "aborted" || cause.name === "AbortError" || cause.name === "AsyncAbortError") {
            state = "unknown";
            readStatus = "unverified";
            break;
        }
        cause = "cause" in cause ? (cause as { cause?: unknown }).cause : undefined;
    }
    return {
        key: spec.key,
        label: spec.label,
        file: spec.file,
        state,
        readStatus,
        count: null,
        message: readStatus === "timed_out" ? "读取超时，未按空数据或正常结果处理" : "读取失败，未按空数据或正常结果处理",
    };
}

function badJsonStorageCheck(spec: StorageAuditSpec): StorageAuditCheck {
    return {
        key: spec.key,
        label: spec.label,
        file: spec.file,
        state: "failed",
        readStatus: "bad_json",
        count: null,
        message: "数据文件格式或版本损坏，体检无法核实",
    };
}

function parseStorageObject(raw: unknown): Record<string, unknown> | null {
    if (raw == null || raw === "") return null;
    let value: unknown = raw;
    if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (!trimmed) return null;
        value = JSON.parse(trimmed);
    }
    if (value === null || value === undefined) return null;
    if (typeof value !== "object" || Array.isArray(value)) throw new SyntaxError("存储应为版本化对象");
    return value as Record<string, unknown>;
}

async function readStorageCheck(plugin: Plugin, spec: StorageAuditSpec, timeoutMs: number): Promise<StorageAuditCheck> {
    let raw: unknown;
    try {
        raw = await withTimeout(() => loadJsonStrict(plugin, spec.file), timeoutMs, spec.label);
    } catch (error) {
        return storageReadFailure(spec, error);
    }
    let parsed: Record<string, unknown> | null;
    try {
        parsed = parseStorageObject(raw);
    } catch {
        return badJsonStorageCheck(spec);
    }
    if (!parsed) {
        return {
            key: spec.key,
            label: spec.label,
            file: spec.file,
            state: "success",
            readStatus: "not_found",
            count: 0,
        };
    }
    try {
        const count = spec.count ? spec.count(parsed) : 0;
        return {
            key: spec.key,
            label: spec.label,
            file: spec.file,
            state: "success",
            readStatus: count > 0 ? "verified" : "not_found",
            count,
        };
    } catch {
        return badJsonStorageCheck(spec);
    }
}

function readFailure(module: AuditModuleKey, error: unknown): AuditModuleResult {
    const failure: AuditModuleResult = {
        module, state: "failed", readStatus: "read_failed", presence: "unverified", count: null, issues: [],
        message: error instanceof Error ? error.message : String(error),
    };
    const seen = new Set<unknown>();
    let cause = error;
    while (cause instanceof Error && !seen.has(cause)) {
        seen.add(cause);
        const kind = "kind" in cause ? cause.kind : undefined;
        if (kind === "timeout" || cause.name === "AsyncTimeoutError") {
            failure.state = "unknown";
            failure.readStatus = "timed_out";
            break;
        }
        if (kind === "aborted" || cause.name === "AbortError" || cause.name === "AsyncAbortError") {
            failure.state = "unknown";
            failure.readStatus = "unverified";
            break;
        }
        if (cause instanceof HealthAuditJsonError || cause instanceof SyntaxError) {
            failure.readStatus = "bad_json";
            break;
        }
        cause = "cause" in cause ? cause.cause : undefined;
    }
    return failure;
}

function verified(module: AuditModuleKey, count: number): AuditModuleResult {
    return { module, state: "success", readStatus: count ? "verified" : "not_found", presence: count ? "found" : "not_found", count, issues: [] };
}

function sourceSucceeded(module: AuditModuleResult): boolean {
    return module.readStatus === "verified" || module.readStatus === "not_found";
}

function systemCheck(
    key: SystemAuditKey,
    label: string,
    state: SystemAuditCheck["state"],
    issueCount: number,
    message?: string,
): SystemAuditCheck {
    return { key, label, state, issueCount, ...(message ? { message } : {}) };
}

async function computeSystemChecks(
    plugin: Plugin,
    settings: ContactsSettings,
    references: HealthAuditReport["references"],
    modules: Record<AuditModuleKey, AuditModuleResult>,
    rosterColumns: Parameters<typeof validateFieldMap>[1] | null,
    timeoutMs: number,
): Promise<SystemAuditCheck[]> {
    const checks: SystemAuditCheck[] = [];
    const rosterReady = sourceSucceeded(modules.roster);

    const anchorIds = [settings.notebookId, settings.hostDocId, settings.dbBlockId, settings.avId];
    const invalidAnchorCount = anchorIds.filter((id) => typeof id !== "string" || !/^\d{14}-[0-9a-z]{7}$/.test(id)).length;
    checks.push(systemCheck(
        "anchors",
        "数据库绑定",
        invalidAnchorCount > 0 ? "failed" : "success",
        invalidAnchorCount,
        invalidAnchorCount > 0 ? "数据库绑定信息不完整或格式异常，请重新绑定后复核" : undefined,
    ));

    if (!rosterReady || !rosterColumns) {
        checks.push(systemCheck("fields", "数据库列匹配", "unknown", 0, "名册读取未核实，数据库列匹配暂无法核实"));
    } else {
        const problems = validateFieldMap(settings.fieldMap, rosterColumns);
        checks.push(systemCheck(
            "fields",
            "数据库列匹配",
            problems.length > 0 ? "failed" : "success",
            problems.length,
            problems.length > 0 ? "数据库列匹配存在缺失或结构变化，可先预览再补建字段" : undefined,
        ));
    }

    if (!rosterReady) {
        checks.push(systemCheck("city", "住址城市", "unknown", 0, "名册读取未核实，住址城市暂无法核对"));
    } else {
        const candidates = scanCityRepairCandidates(references.people.map((person) => ({
            docId: person.docId,
            name: person.name,
            locations: person.locations,
        })));
        checks.push(systemCheck(
            "city",
            "住址城市",
            "success",
            candidates.length,
            candidates.length > 0 ? "发现可重新识别的住址城市，可在下方先预览再修复" : undefined,
        ));
    }

    try {
        const preview = await withTimeout(() => previewOrganizationProjections(plugin, settings), timeoutMs, "组织关联段落");
        const pending = preview.targets.filter((target) => target.state !== "unchanged").length;
        checks.push(systemCheck(
            "organizationProjections",
            "组织关联段落",
            "success",
            pending,
            pending > 0 ? "组织关联段落与最新资料不一致，可在下方预览后逐项修复" : undefined,
        ));
    } catch (error) {
        checks.push(systemCheck(
            "organizationProjections",
            "组织关联段落",
            "failed",
            0,
            error instanceof Error && error.message ? error.message : "组织关联段落核对失败",
        ));
    }

    try {
        const pending = await withTimeout(() => listPendingManagedSections(plugin), timeoutMs, "档案固定段落");
        checks.push(systemCheck(
            "managedSections",
            "档案固定段落",
            "success",
            pending.length,
            pending.length > 0 ? "存在待核对的固定段落，可在下方逐条对照后选择保留原文或采用模板" : undefined,
        ));
    } catch {
        checks.push(systemCheck(
            "managedSections",
            "档案固定段落",
            "failed",
            0,
            "固定段落待核对列表读取失败，未按正常空态处理",
        ));
    }

    return checks;
}

export async function auditWorkspaceDataReport(plugin: Plugin, settings: ContactsSettings, options: HealthAuditRunOptions = {}): Promise<HealthAuditReportWithCoverage> {
    const fullAudit = options.modules === undefined && options.storageKeys === undefined;
    const selected = [...new Set(options.modules ?? (fullAudit ? HEALTH_AUDIT_MODULES : []))];
    if (selected.some((module) => !HEALTH_AUDIT_MODULES.includes(module))) throw new Error("未知体检模块");
    const selectedStorage = [...new Set(options.storageKeys ?? (fullAudit ? HEALTH_AUDIT_STORAGE_MODULES : []))];
    if (selectedStorage.some((key) => !STORAGE_SPEC_BY_KEY.has(key))) throw new Error("未知体检存储项");
    const timeoutMs = options.timeoutMs ?? 15_000;
    const previousWithCoverage = options.previous && isHealthAuditReportWithCoverage(options.previous) ? options.previous : null;
    const references: HealthAuditReport["references"] = { people: [], organizationDocIds: [], ...options.previous?.references };
    let rosterColumns: Parameters<typeof validateFieldMap>[1] | null = null;
    const modules = Object.fromEntries(HEALTH_AUDIT_MODULES.map((module) => {
        const old = options.previous?.modules[module];
        return [module, old ? { ...old, issues: [...old.issues] } : {
            module, state: "unknown", readStatus: "unverified", presence: "unverified", count: null, issues: [], message: "本模块尚未读取核实",
        }];
    })) as Record<AuditModuleKey, AuditModuleResult>;

    await Promise.all(selected.map(async (module) => {
        try {
            const data = await withTimeout(async () => {
                if (module === "roster") {
                    const rendered = await renderView(settings.avId, settings.dbBlockId);
                    const problems = validateFieldMap(settings.fieldMap, rendered.view.columns);
                    if (problems.length) throw new Error(`名册字段来源无法核实：${problems.map((problem) => problem.message).join("；")}`);
                    rosterColumns = rendered.view.columns;
                    const people = rosterFromRender(rendered, settings.fieldMap);
                    return { count: people.length, references: { people } };
                }
                if (module === "interactions") {
                    const interactions = decodeAuditInteractions(await loadJsonStrict(plugin, INTERACTION_STORAGE_KEY));
                    return { count: interactions.events.length, references: { interactions } };
                }
                if (module === "followUps") {
                    const followUps = decodeAuditFollowUps(await loadJsonStrict(plugin, FOLLOW_UP_STORAGE_KEY));
                    return { count: followUps.items.length, references: { followUps } };
                }
                if (module === "organizationMembers") {
                    const organizationMembers = decodeAuditOrganizationMembers(await loadJsonStrict(plugin, ORG_MEMBERSHIP_STORAGE_KEY));
                    const [organizations, markerCounts, organizationLinkBlocks] = await Promise.all([scanOrganizations(), countOrgMarkers(), findOrgLinkBlocks()]);
                    return {
                        count: organizationMembers.length,
                        references: {
                            organizationMembers,
                            organizationDocIds: organizations.map((organization) => organization.docId),
                            organizationNames: new Map(organizations.map((organization) => [organization.docId, organization.name] as const)),
                            organizationMarkerCounts: markerCounts,
                            organizationLinkBlocks,
                        },
                    };
                }
                const selfIdentity = decodeAuditSelfIdentity(await loadJsonStrict(plugin, SELF_IDENTITY_STORAGE_KEY));
                return { count: selfIdentity ? 1 : 0, references: { selfIdentity } };
            }, timeoutMs, MODULE_LABELS[module]);
            Object.assign(references, data.references);
            modules[module] = verified(module, data.count);
        } catch (error) {
            modules[module] = { ...readFailure(module, error), issues: [...modules[module].issues], stale: modules[module].issues.length > 0 };
        }
    }));

    const rosterReady = sourceSucceeded(modules.roster);
    const identityReady = sourceSucceeded(modules.selfIdentity);
    const ordinaryPeople = references.people.filter((person) => person.docId !== references.selfIdentity?.selfDocId);
    for (const module of HEALTH_AUDIT_MODULES) {
        if (!sourceSucceeded(modules[module])) continue;
        const previousIssues = modules[module].issues.length ? modules[module].issues : options.previous?.modules[module].issues ?? [];
        const unknown = (message: string) => {
            modules[module] = { ...modules[module], state: "unknown", issues: previousIssues, stale: previousIssues.length > 0, message };
        };
        modules[module] = { ...modules[module], state: "success", issues: [], stale: false, message: undefined };
        if (module === "roster") {
            if (!identityReady) { unknown("本人身份未核实，普通联系人范围未知；不按无本人处理"); continue; }
            const pairs = findDuplicatePairs(ordinaryPeople).map((pair) => ({ a: pair.a, b: pair.b }));
            modules[module].issues = runRosterAudit(references.people, pairs, references.selfIdentity);
        } else if (module === "selfIdentity") {
            if (!references.selfIdentity) continue;
            if (!rosterReady) { unknown("本人身份已读取，但名册未核实绑定目标"); continue; }
            modules[module].issues = runSelfIdentityAudit({ people: references.people, identity: references.selfIdentity });
        } else if (module === "interactions") {
            if (!references.interactions?.events.length) continue;
            if (!rosterReady || !identityReady) { unknown("互动已读取，但名册或本人身份未核实，互动归属与提醒范围未知"); continue; }
            const counts: Record<string, number> = {};
            const latest: Record<string, number> = {};
            for (const event of references.interactions.events) {
                if (event.personDocId === references.selfIdentity?.selfDocId) continue;
                counts[event.personDocId] = (counts[event.personDocId] ?? 0) + 1;
                latest[event.personDocId] = Math.max(latest[event.personDocId] ?? 0, event.occurredAt);
            }
            modules[module].issues = runInteractionAudit({ people: ordinaryPeople, interactionCounts: counts, lastInteractionAt: latest });
        } else if (module === "followUps") {
            if (!references.followUps?.items.length) continue;
            if (!rosterReady || !identityReady) { unknown("跟进已读取，但名册或本人身份未核实，跟进目标范围未知"); continue; }
            modules[module].issues = runFollowUpAudit(ordinaryPeople, references.followUps.items.filter((item) => item.personDocId !== references.selfIdentity?.selfDocId));
        } else {
            if (!references.organizationMembers?.length) continue;
            if (!rosterReady) { unknown("组织成员已读取，但名册未核实，人物归属未知"); continue; }
            const baseIssues = runOrganizationMemberAudit({ people: references.people, memberships: references.organizationMembers, organizationDocIds: references.organizationDocIds });
            const orgPeople = new Map(references.people.map((person) => [person.docId, person.name] as const));
            const orgIds = new Set(references.organizationDocIds);
            const supplementalOrgIssues = runOrgHealthAudit({
                memberships: references.organizationMembers,
                rosterDocIds: new Set(references.people.map((person) => person.docId)),
                reachableOrgDocIds: orgIds,
                orgNames: references.organizationNames ?? new Map(references.organizationDocIds.map((id) => [id, id] as const)),
                personNames: orgPeople,
                markerCounts: references.organizationMarkerCounts,
                orgLinkBlockRoots: references.organizationLinkBlocks,
                activePersonDocIds: new Set(references.organizationMembers.filter((membership) => membership.status === "active").map((membership) => membership.personDocId)),
            }).filter((issue) => issue.kind !== "orphanOrgMember" && issue.kind !== "invertedMembershipPeriod");
            modules[module].issues = [...baseIssues, ...supplementalOrgIssues];
        }
    }

    // ---- 26 项存储覆盖（复用 4 项既有模块结果，其余 22 项逐项只读校验） ----
    const storageMap = new Map<StorageAuditKey, StorageAuditCheck>();
    for (const spec of STORAGE_AUDIT_SPECS) {
        const previous = previousWithCoverage?.storageChecks.find((check) => check.key === spec.key);
        storageMap.set(spec.key, previous ? { ...previous } : unknownStorageCheck(spec));
    }
    for (const spec of STORAGE_AUDIT_SPECS) {
        if (spec.module) storageMap.set(spec.key, storageCheckFromModule(spec, modules[spec.module]));
    }
    const reads = selectedStorage
        .map((key) => STORAGE_SPEC_BY_KEY.get(key)!)
        .filter((spec) => !spec.module);
    await Promise.all(reads.map(async (spec) => {
        storageMap.set(spec.key, await readStorageCheck(plugin, spec, timeoutMs));
    }));
    const storageChecks = STORAGE_AUDIT_SPECS.map((spec) => storageMap.get(spec.key)!);

    let systemChecks: SystemAuditCheck[];
    if (fullAudit) {
        systemChecks = await computeSystemChecks(plugin, settings, references, modules, rosterColumns, timeoutMs);
    } else {
        systemChecks = previousWithCoverage?.systemChecks ?? [];
    }

    return {
        ...buildHealthAuditReport(modules, references),
        storageChecks,
        systemChecks,
    };
}

export async function retryFailedHealthAuditModules(plugin: Plugin, settings: ContactsSettings, previous: HealthAuditReport): Promise<HealthAuditReportWithCoverage> {
    const failed = HEALTH_AUDIT_MODULES.filter((module) => previous.modules[module].state === "failed");
    const previousCoverage = isHealthAuditReportWithCoverage(previous) ? previous : null;
    const failedStorage = (previousCoverage?.storageChecks ?? [])
        .filter((check) => check.state === "failed" && !STORAGE_SPEC_BY_KEY.get(check.key)?.module)
        .map((check) => check.key);
    if (!failed.length && !failedStorage.length) {
        if (previousCoverage) return previousCoverage;
        return auditWorkspaceDataReport(plugin, settings, { modules: [], storageKeys: [], previous });
    }
    return auditWorkspaceDataReport(plugin, settings, { modules: failed, storageKeys: failedStorage, previous });
}

export class HealthAuditIncompleteError extends Error {
    readonly report: HealthAuditReport;

    constructor(report: HealthAuditReport) {
        const statusLabel: Partial<Record<AuditReadStatus, string>> = {
            read_failed: "读取失败",
            timed_out: "读取超时",
            bad_json: "数据损坏",
            unverified: "未核实",
        };
        const failures = Object.values(report.modules).filter((module) => module.state !== "success")
            .map((module) => `${MODULE_LABELS[module.module]}（${statusLabel[module.readStatus] ?? "未核实"}）`).join("、");
        super(`资料体检未完成，受影响模块：${failures}`);
        this.name = "HealthAuditIncompleteError";
        this.report = report;
    }
}

export async function auditWorkspaceData(plugin: Plugin, settings: ContactsSettings): Promise<AuditIssue[]> {
    const report = await auditWorkspaceDataReport(plugin, settings);
    if (Object.values(report.modules).some((module) => module.state !== "success")) throw new HealthAuditIncompleteError(report);
    return report.issues;
}
