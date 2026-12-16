import { DEFAULT_VIEW_PREFERENCES, normalizeViewPreferences, normalizeViewPreferencesForWrite, VIEW_PREFERENCES_VERSION } from "./preferences.ts";
import type { DecodeViewPreferencesOptions, PeopleViewMode, ViewPreferences } from "./preferences";
import type { PeopleSortMode } from "./sort-modes";

export type PreferencePatch = Partial<Omit<ViewPreferences, "schemaVersion" | "revision">>;

export interface PendingFieldState<T> {
    readonly value: T;
    readonly request: number;
}

/**
 * 联系人页显式偏好（排序 / 星标置顶 / 视图形态 / 表格列 / 已保存视图）并发状态协调器：
 * - 每次手动切换都相对最新本地意图计算差量（防止 `name -> updated -> name` 第二次被吞掉）；
 * - 无论写入成功还是失败，均按请求序号精确结算 pending 标志（绝不卡死并屏蔽后续设置页新 revision）；
 * - 飞行期间收到旧/中间响应不会让本地界面回闪。
 */
export class PeoplePreferenceSync {
    private confirmed: ViewPreferences;
    private localIntent: ViewPreferences;
    private failedPatch: PreferencePatch = {};
    private confirmedFieldRevision: Partial<Record<keyof PreferencePatch, number>> = {};
    private requestPatches = new Map<number, { patch: PreferencePatch; baseRevision: number; baseValues: Partial<ViewPreferences> }>();
    private latestRequestByKey: Partial<Record<keyof PreferencePatch, number>> = {};
    private requestSeq = 0;
    private inFlightRequests = new Set<number>();
    private pending: {
        peopleSort?: PendingFieldState<PeopleSortMode>;
        pinStarredFirst?: PendingFieldState<boolean>;
        peopleView?: PendingFieldState<PeopleViewMode>;
    } = {};

    constructor(initial: ViewPreferences) {
        const normalized = normalizeViewPreferences(initial);
        this.confirmed = normalized;
        this.localIntent = normalized;
    }

    getConfirmed(): ViewPreferences {
        return this.confirmed;
    }

    getIntent(): ViewPreferences {
        return this.localIntent;
    }

    getFailedPatch(): PreferencePatch {
        return { ...this.failedPatch };
    }

    hasFailedPatch(): boolean {
        return Object.keys(this.failedPatch).length > 0;
    }

    getRetryCandidate(): ViewPreferences {
        return normalizeViewPreferences({
            ...this.confirmed,
            ...this.failedPatch,
        });
    }

    hasPendingSort(): boolean {
        return this.pending.peopleSort !== undefined;
    }

    hasPendingPin(): boolean {
        return this.pending.pinStarredFirst !== undefined;
    }

    hasPendingViewMode(): boolean {
        return this.pending.peopleView !== undefined;
    }

    stagePatch(patch: PreferencePatch): { request: number; next: ViewPreferences; baseline: ViewPreferences } {
        const request = ++this.requestSeq;
        this.inFlightRequests.add(request);
        const storedPatch: Record<string, unknown> = {};
        const baseValues: Record<string, unknown> = {};
        for (const key of Object.keys(patch) as (keyof PreferencePatch)[]) {
            if (patch[key] !== undefined) {
                storedPatch[key] = patch[key];
                baseValues[key] = this.confirmed[key];
                this.latestRequestByKey[key] = request;
            }
        }
        this.requestPatches.set(request, {
            patch: storedPatch as PreferencePatch,
            baseRevision: this.confirmed.revision,
            baseValues: baseValues as Partial<ViewPreferences>,
        });
        const baseline = normalizeViewPreferences(this.localIntent);
        const next = normalizeViewPreferences({ ...baseline, ...patch });
        this.localIntent = next;
        if (patch.peopleSort !== undefined) {
            this.pending.peopleSort = { value: next.peopleSort, request };
        }
        if (patch.pinStarredFirst !== undefined) {
            this.pending.pinStarredFirst = { value: next.pinStarredFirst, request };
        }
        if (patch.peopleView !== undefined) {
            this.pending.peopleView = { value: next.peopleView, request };
        }
        return { request, next, baseline };
    }

    stageRetry(): { request: number; next: ViewPreferences; baseline: ViewPreferences } {
        return this.stagePatch({ ...this.failedPatch });
    }

    settleSuccess(request: number, saved?: ViewPreferences): void {
        this.inFlightRequests.delete(request);
        const settled = this.requestPatches.get(request);
        this.requestPatches.delete(request);
        if (settled) {
            for (const key of Object.keys(settled.patch) as (keyof PreferencePatch)[]) {
                if (this.latestRequestByKey[key] === request) {
                    delete this.failedPatch[key];
                }
            }
        }
        if (this.pending.peopleSort?.request === request) delete this.pending.peopleSort;
        if (this.pending.pinStarredFirst?.request === request) delete this.pending.pinStarredFirst;
        if (this.pending.peopleView?.request === request) delete this.pending.peopleView;
        if (saved) {
            const normalized = normalizeViewPreferences(saved);
            if (normalized.revision >= this.confirmed.revision) {
                const prevConfirmed = this.confirmed;
                this.confirmed = normalized;
                if (normalized.revision > prevConfirmed.revision) {
                    for (const key of Object.keys(normalized) as (keyof PreferencePatch)[]) {
                        if (JSON.stringify(prevConfirmed[key]) !== JSON.stringify(normalized[key])) {
                            this.confirmedFieldRevision[key] = normalized.revision;
                        }
                    }
                }
            }
        }
        if (this.inFlightRequests.size === 0) {
            this.localIntent = this.confirmed;
        }
    }

    settleFailure(request: number, _failedNext?: ViewPreferences): void {
        this.inFlightRequests.delete(request);
        const failed = this.requestPatches.get(request);
        this.requestPatches.delete(request);
        if (failed) {
            const nextFailed: Record<string, unknown> = { ...this.failedPatch };
            for (const key of Object.keys(failed.patch) as (keyof PreferencePatch)[]) {
                const fieldRevision = this.confirmedFieldRevision[key] ?? 0;
                const supersededByNewerConfirmed = fieldRevision > failed.baseRevision
                    || (this.confirmed.revision > failed.baseRevision
                        && JSON.stringify(this.confirmed[key]) !== JSON.stringify(failed.baseValues[key]));
                if (supersededByNewerConfirmed) {
                    delete nextFailed[key];
                    continue;
                }
                if (this.latestRequestByKey[key] === request) {
                    nextFailed[key] = failed.patch[key];
                }
            }
            this.failedPatch = nextFailed as PreferencePatch;
        }
        if (this.pending.peopleSort?.request === request) delete this.pending.peopleSort;
        if (this.pending.pinStarredFirst?.request === request) delete this.pending.pinStarredFirst;
        if (this.pending.peopleView?.request === request) delete this.pending.peopleView;
        if (this.inFlightRequests.size === 0) {
            this.localIntent = this.confirmed;
        }
    }

    receiveConfirmed(incoming: ViewPreferences): {
        confirmed: ViewPreferences;
        pinToApply: boolean | null;
        viewModeToApply: "cards" | "table" | null;
        hasFailedPatch: boolean;
    } {
        const normalized = normalizeViewPreferences(incoming);
        if (normalized.revision < this.confirmed.revision) {
            return {
                confirmed: this.confirmed,
                pinToApply: null,
                viewModeToApply: null,
                hasFailedPatch: this.hasFailedPatch(),
            };
        }
        const prevConfirmed = this.confirmed;
        this.confirmed = normalized;
        if (normalized.revision > prevConfirmed.revision) {
            for (const key of Object.keys(normalized) as (keyof PreferencePatch)[]) {
                if (JSON.stringify(prevConfirmed[key]) !== JSON.stringify(normalized[key])) {
                    this.confirmedFieldRevision[key] = normalized.revision;
                }
            }
            if (this.hasFailedPatch()) {
                const remaining: Record<string, unknown> = { ...this.failedPatch };
                for (const key of Object.keys(remaining) as (keyof PreferencePatch)[]) {
                    if (JSON.stringify(prevConfirmed[key]) !== JSON.stringify(normalized[key])) {
                        delete remaining[key];
                    }
                }
                this.failedPatch = remaining as PreferencePatch;
            }
        }
        if (this.inFlightRequests.size === 0) {
            this.localIntent = normalized;
        }
        if (this.pending.peopleSort && normalized.peopleSort === this.pending.peopleSort.value && !this.inFlightRequests.has(this.pending.peopleSort.request)) {
            delete this.pending.peopleSort;
        }
        let pinToApply: boolean | null = null;
        if (this.pending.pinStarredFirst) {
            if (normalized.pinStarredFirst === this.pending.pinStarredFirst.value && !this.inFlightRequests.has(this.pending.pinStarredFirst.request)) {
                delete this.pending.pinStarredFirst;
                pinToApply = normalized.pinStarredFirst;
            }
        } else {
            pinToApply = normalized.pinStarredFirst;
        }
        let viewModeToApply: "cards" | "table" | null = null;
        const incomingView = normalized.peopleView === "table" ? "table" : "cards";
        if (this.pending.peopleView) {
            if (normalized.peopleView === this.pending.peopleView.value && !this.inFlightRequests.has(this.pending.peopleView.request)) {
                delete this.pending.peopleView;
                viewModeToApply = incomingView;
            }
        } else {
            viewModeToApply = incomingView;
        }
        return {
            confirmed: normalized,
            pinToApply,
            viewModeToApply,
            hasFailedPatch: this.hasFailedPatch(),
        };
    }
}

export function decodeViewPreferences(raw: unknown, options?: DecodeViewPreferencesOptions): ViewPreferences {
    if (raw === null || raw === "") return normalizeViewPreferences({}, options);
    if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("偏好存储损坏，请先核实原文件");
    const record = raw as Record<string, unknown>;
    if (record.schemaVersion !== undefined && record.schemaVersion !== VIEW_PREFERENCES_VERSION) {
        throw new Error("偏好存储版本不兼容，请先核实原文件");
    }
    if (record.revision !== undefined && (typeof record.revision !== "number" || !Number.isSafeInteger(record.revision) || record.revision < 0)) {
        throw new Error("偏好存储 revision 非法，请先核实原文件");
    }
    return normalizeViewPreferences(record, options);
}

export function diffViewPreferences(baseline: ViewPreferences, next: ViewPreferences): PreferencePatch {
    const previous = normalizeViewPreferences(baseline);
    const submitted = normalizeViewPreferences(next);
    const patch: Record<string, unknown> = {};
    for (const key of Object.keys(DEFAULT_VIEW_PREFERENCES) as (keyof ViewPreferences)[]) {
        if (key === "schemaVersion" || key === "revision") continue;
        if (JSON.stringify(previous[key]) !== JSON.stringify(submitted[key])) patch[key] = submitted[key];
    }
    return patch as PreferencePatch;
}

export function rebasePreferenceDraft(latest: ViewPreferences, draft: ViewPreferences, baseline: ViewPreferences): ViewPreferences {
    return normalizeViewPreferences({ ...latest, ...diffViewPreferences(baseline, draft) });
}

export function applyPreferencePatch(latest: ViewPreferences, patch: PreferencePatch): ViewPreferences {
    const merged = normalizeViewPreferencesForWrite({ ...latest, ...patch });
    if (Object.keys(diffViewPreferences(latest, merged)).length === 0) return latest;
    if (latest.revision === Number.MAX_SAFE_INTEGER) throw new Error("偏好 revision 已达上限，操作已停止");
    return { ...merged, revision: latest.revision + 1 };
}
