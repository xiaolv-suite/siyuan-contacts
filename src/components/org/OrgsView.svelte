<script lang="ts">
    /** B13.5a 组织视图：组织卡片列表（活跃/归档），管理动作经组织管理弹窗承载。
     *  数据经 facade（listOrganizations），读取失败显式错误可重试（读故障显式化）。 */
    import { Building2, Plus, Users, Network, ExternalLink, Sparkles } from "@lucide/svelte";
    import ViewState from "../ViewState.svelte";
    import { translateText } from "../../domain/translation";
    import { CONTACTS_CONTEXT_KEY, type IOrgContext } from "../../core/context";
    import type { OrganizationWithMembers } from "../../services/org";
    import type { ContactSummary } from "../../domain/person";
    import type { LightweightAffiliation } from "../../domain/lightweight-org";
    import type { UpgradeLightweightOrgOptions, UpgradeLightweightOrgResult } from "../../services/lightweight-org";
    import { filterOrganizations, type OrganizationStatusFilter } from "../../domain/organization-scan";
    import { getContext, onDestroy, untrack, tick } from "svelte";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { resolveAvatarUrl } from "../../shared/avatar-processor.ts";
    import { toLocalDateKey } from "../../domain/interactions";

    let {
        revision = 0,
        i18n,
        orgContext,
        orgsActive = false,
        onOpenOrgManager,
        onCreateOrganization,
        onEditOrganization,
        onOpenPeople,
        onOpenGraphOrg,
        onOpenPerson,
    }: {
        revision?: number;
        i18n?: Readonly<Record<string, string>>;
        /** 低频分包懒加载时独立 Svelte 运行时无法继承主包 Context，由主包显式传入同一 IOrgContext 窄契约。 */
        orgContext?: IOrgContext & { openDoc?: (docId: string) => void; openDocMenu?: (docId: string, e: MouseEvent) => void };
        /** 组织 tab 真正激活后才读取待升级常用单位名册，避免文档直达人物详情时产生多余 contactRead。 */
        orgsActive?: boolean;
        onOpenOrgManager: (docId?: string) => void;
        onCreateOrganization?: () => void;
        onEditOrganization?: (docId: string) => void;
        onOpenPeople?: (focus?: { itemIds?: readonly string[]; label?: string; workQuery?: string; memberDocIds?: readonly string[] }) => void;
        onOpenGraphOrg?: (orgDocId: string) => void;
        onOpenPerson?: (docId: string) => void;
    } = $props();

    // 真正从 Context 消费 IOrgContext 窄契约！（分包挂载时退回主包传入的同一契约对象）
    const contextOrg = getContext<IOrgContext & { openDoc?: (docId: string) => void; openDocMenu?: (docId: string, e: MouseEvent) => void }>(CONTACTS_CONTEXT_KEY);
    // svelte-ignore state_referenced_locally
    const activeOrg = contextOrg ?? orgContext;
    if (!activeOrg) {
        throw new Error("[OrgsView] 缺少必要的 IOrgContext 上下文");
    }
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));
    type OrgFacadeExtras = {
        listContacts?: () => Promise<ContactSummary[]>;
        upgradeLightweightOrgToFormal?: (personDocId: string, lightweightOrgId: string) => Promise<UpgradeLightweightOrgResult>;
        orgService?: {
            upgradeLightweightOrg?: (personDocId: string, lightweightOrgId: string, options?: UpgradeLightweightOrgOptions) => Promise<UpgradeLightweightOrgResult>;
        };
    };
    const orgFacade = activeOrg as typeof activeOrg & OrgFacadeExtras;

    let orgs: OrganizationWithMembers[] = $state([]);
    let loading = $state(true);
    let errorText = $state("");
    let organizationCursor = $state<string | null>(null);
    let organizationHasMore = $state(false);
    let organizationLoadingMore = $state(false);
    let organizationLoadError = $state("");
    let organizationQuery = $state("");
    let organizationStatus = $state<OrganizationStatusFilter>("all");
    let failedLogoUrls = $state<Record<string, string>>({});
    let cockpitElement: HTMLElement | undefined = $state();

    async function selectOrgCard(docId: string) {
        activeOrgDocId = docId;
        await tick();
        cockpitElement?.scrollIntoView({ behavior: (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) ? "auto" : "smooth", block: "nearest" });
    }
    let refreshVersion = 0;
    let organizationLoadGeneration = 0;
    let alive = true;
    onDestroy(() => { alive = false; refreshVersion += 1; organizationLoadGeneration += 1; });

    async function refresh() {
        if (orgsActive) void loadLightweightRoster();
        const version = ++refreshVersion;
        loading = true;
        errorText = "";
        organizationLoadError = "";
        organizationLoadingMore = false;
        organizationCursor = null;
        organizationHasMore = false;
        const generation = ++organizationLoadGeneration;
        try {
            if (activeOrg?.listOrganizationsPage) {
                const page = await activeOrg.listOrganizationsPage({ limit: 200 });
                if (!alive || version !== refreshVersion || generation !== organizationLoadGeneration) return;
                if (page.hasMore && !page.nextRootId) throw new Error("组织首屏分页缺少后续游标，已停止继续读取");
                orgs = page.organizations;
                organizationCursor = page.nextRootId;
                organizationHasMore = page.hasMore;
                loading = false;
                void loadRemainingOrganizations(version, generation);
                return;
            }
            const result = activeOrg ? await activeOrg.listOrganizations() : [];
            // 旧版全量入口没有分页代际可依赖；组件卸载后也必须丢弃迟到结果，
            // 否则切页期间会向已销毁视图回填旧组织列表并触发响应式更新。
            if (alive && version === refreshVersion && generation === organizationLoadGeneration) orgs = result;
        } catch (error) {
            if (alive && version === refreshVersion && generation === organizationLoadGeneration) {
                /* 读取失败不能被渲染成空组织列表；保留“待核实”状态和
                 * 可操作的统一提示，避免暴露内核路由或重复拼接异常细节。 */
                errorText = `组织状态未核实：${requestErrorMessage(error)}`;
            }
        } finally {
            if (alive && version === refreshVersion && generation === organizationLoadGeneration) loading = false;
        }
    }

    async function loadRemainingOrganizations(version: number, generation: number) {
        if (!activeOrg?.listOrganizationsPage || !organizationHasMore || !organizationCursor) return;
        organizationLoadingMore = true;
        organizationLoadError = "";
        try {
            while (organizationHasMore && organizationCursor && alive
                && version === refreshVersion && generation === organizationLoadGeneration) {
                const page = await activeOrg.listOrganizationsPage({ afterRootId: organizationCursor, limit: 200 });
                if (!alive || version !== refreshVersion || generation !== organizationLoadGeneration) return;
                if (page.organizations.length === 0 && page.hasMore && !page.scannedRootCount) throw new Error("组织分页返回空页但仍有后续数据，已停止继续读取");
                const known = new Set(orgs.map((org) => org.docId));
                const duplicate = page.organizations.find((org) => known.has(org.docId));
                if (duplicate) throw new Error(`组织分页出现重复文档「${duplicate.name}」，已停止继续读取`);
                if (page.hasMore && !page.nextRootId) throw new Error("组织分页缺少后续游标，已停止继续读取");
                orgs = [...orgs, ...page.organizations];
                organizationCursor = page.nextRootId;
                organizationHasMore = page.hasMore;
            }
        } catch (error) {
            if (alive && version === refreshVersion && generation === organizationLoadGeneration) {
                organizationLoadError = requestErrorMessage(error);
            }
        } finally {
            if (generation === organizationLoadGeneration) organizationLoadingMore = false;
        }
    }

    function retryRemainingOrganizations() {
        if (organizationLoadingMore || !organizationHasMore || !organizationCursor) return;
        void loadRemainingOrganizations(refreshVersion, organizationLoadGeneration);
    }

    let rosterPeople = $state<ContactSummary[]>([]);
    let lightweightLoading = $state(false);
    let lightweightError = $state("");
    let upgradingLightweightKey = $state("");
    let lightweightNotice = $state("");
    let lightweightNoticeError = $state(false);

    async function loadLightweightRoster() {
        if (typeof orgFacade.listContacts !== "function") {
            rosterPeople = [];
            return;
        }
        lightweightLoading = true;
        lightweightError = "";
        try {
            const people = await orgFacade.listContacts.call(activeOrg);
            if (alive) rosterPeople = Array.isArray(people) ? people : [];
        } catch (error) {
            if (alive) {
                rosterPeople = [];
                lightweightError = requestErrorMessage(error);
            }
        } finally {
            if (alive) lightweightLoading = false;
        }
    }

    $effect(() => {
        revision;
        void refresh();
    });

    /* 卡片排序：活跃在前（名称序），归档垫底 */
    const sortedOrgs = $derived.by(() => {
        const active = orgs.filter((org) => !org.archived).sort((first, second) => first.name.localeCompare(second.name, "zh-Hans-CN") || first.docId.localeCompare(second.docId));
        const archived = orgs.filter((org) => org.archived).sort((first, second) => first.name.localeCompare(second.name, "zh-Hans-CN") || first.docId.localeCompare(second.docId));
        return [...active, ...archived];
    });
    const duplicateNames = $derived.by(() => {
        const names = new Set<string>();
        const duplicates = new Set<string>();
        for (const o of orgs) {
            if (names.has(o.name)) duplicates.add(o.name);
            names.add(o.name);
        }
        return duplicates;
    });
    const filteredOrgs = $derived.by(() => {
        return filterOrganizations(sortedOrgs, { query: organizationQuery, status: organizationStatus });
    });
    const organizationFilterActive = $derived(organizationQuery.trim().length > 0 || organizationStatus !== "all");
    const activeCountOf = (org: OrganizationWithMembers) => org.memberships.filter((membership) => membership.status === "active").length;
    const formerCountOf = (org: OrganizationWithMembers) => org.memberships.filter((membership) => membership.status === "former").length;
    // 资源文件（assets/…）在插件页面里是相对路径，展示前统一解析为宿主可加载的绝对地址。
    const logoUrlOf = (org: OrganizationWithMembers) => resolveAvatarUrl(org.profile?.logoDataUrl || org.profile?.logoUrl || "");

    function markLogoFailed(docId: string, url: string) {
        failedLogoUrls = { ...failedLogoUrls, [docId]: url };
    }
    const totalActiveMembers = $derived.by(() => {
        const people = new Set<string>();
        for (const org of orgs) {
            for (const membership of org.memberships) {
                if (membership.status === "active") people.add(membership.personDocId);
            }
        }
        return people.size;
    });

    const totalFormerMembers = $derived.by(() => {
        const people = new Set<string>();
        for (const org of orgs) {
            for (const membership of org.memberships) {
                if (membership.status === "former") people.add(membership.personDocId);
            }
        }
        return people.size;
    });

    type PendingLightweightGroup = {
        key: string;
        name: string;
        count: number;
        peopleCount: number;
        entries: Array<{ personDocId: string; personName: string; item: LightweightAffiliation }>;
        archivedOrg?: OrganizationWithMembers;
    };

    const lightweightGroups = $derived.by<PendingLightweightGroup[]>(() => {
        const formalByKey = new Map<string, OrganizationWithMembers[]>();
        for (const org of orgs) {
            if (org.removed) continue;
            const key = org.name.trim().toLowerCase();
            if (!key) continue;
            const list = formalByKey.get(key) ?? [];
            list.push(org);
            formalByKey.set(key, list);
        }
        const groups = new Map<string, PendingLightweightGroup>();
        for (const person of rosterPeople) {
            const seenPerPerson = new Set<string>();
            for (const item of person.lightweightOrgs ?? []) {
                const company = (item.company ?? "").trim();
                if (!company) continue;
                const key = company.toLowerCase();
                if (seenPerPerson.has(key)) continue;
                seenPerPerson.add(key);
                const formals = formalByKey.get(key) ?? [];
                if (formals.some((org) => !org.archived)) continue;
                const archivedOrg = formals.find((org) => org.archived && !org.removed);
                const current = groups.get(key) ?? {
                    key,
                    name: company,
                    count: 0,
                    peopleCount: 0,
                    entries: [],
                    archivedOrg,
                };
                current.entries.push({ personDocId: person.docId, personName: person.name, item });
                current.count += 1;
                current.peopleCount = new Set(current.entries.map((entry) => entry.personDocId)).size;
                if (archivedOrg) current.archivedOrg = archivedOrg;
                groups.set(key, current);
            }
        }
        return [...groups.values()].sort((left, right) =>
            right.peopleCount - left.peopleCount
            || right.count - left.count
            || left.name.localeCompare(right.name, "zh-CN"));
    });

    function lightweightEntrySummary(entry: { personName: string; item: LightweightAffiliation }): string {
        return [entry.personName, entry.item.department, entry.item.title].filter(Boolean).join(" · ");
    }

    async function callLightweightUpgrade(
        personDocId: string,
        lightweightOrgId: string,
        options?: UpgradeLightweightOrgOptions,
    ): Promise<UpgradeLightweightOrgResult> {
        const service = orgFacade.orgService;
        if (options && typeof service?.upgradeLightweightOrg === "function") {
            return service.upgradeLightweightOrg(personDocId, lightweightOrgId, options);
        }
        if (!options && typeof orgFacade.upgradeLightweightOrgToFormal === "function") {
            return orgFacade.upgradeLightweightOrgToFormal.call(activeOrg, personDocId, lightweightOrgId);
        }
        if (typeof service?.upgradeLightweightOrg === "function") {
            return service.upgradeLightweightOrg(personDocId, lightweightOrgId, options ?? {});
        }
        throw new Error(text("wc2_lightweightUpgradeUnavailable", "当前宿主未提供轻量单位升级接口"));
    }

    async function upgradeLightweightGroup(group: PendingLightweightGroup, mode: "normal" | "restore" | "history" = "normal"): Promise<void> {
        if (upgradingLightweightKey || lightweightLoading) return;
        upgradingLightweightKey = group.key;
        lightweightNotice = "";
        lightweightNoticeError = false;
        let upgraded = 0;
        let failed = 0;
        let lastError = "";
        let conflictName = "";
        try {
            for (const entry of group.entries) {
                try {
                    const options: UpgradeLightweightOrgOptions | undefined = mode === "restore"
                        ? { restoreArchived: true }
                        : mode === "history"
                            ? { asHistory: true, leftOn: toLocalDateKey(new Date()) }
                            : undefined;
                    const result = await callLightweightUpgrade(entry.personDocId, entry.item.id, options);
                    if (result.archivedConflict) {
                        conflictName = result.archivedOrgName || group.archivedOrg?.name || group.name;
                        break;
                    }
                    if (result.upgraded) upgraded += 1;
                } catch (error) {
                    failed += 1;
                    lastError = requestErrorMessage(error);
                }
            }
            if (!alive) return;
            if (conflictName) {
                lightweightNotice = text("wc2_lightweightArchivedConflict", "同名正式机构「{name}」已归档，请选择恢复机构并升级，或转入历史成员。", { name: conflictName });
                lightweightNoticeError = true;
                return;
            }
            if (upgraded > 0 && failed > 0) {
                lightweightNotice = text("wc2_lightweightUpgradePartial", "「{name}」已升级 {upgraded} 条，失败 {failed} 条：{error}", { name: group.name, upgraded, failed, error: lastError || "—" });
                lightweightNoticeError = true;
            } else if (upgraded > 0) {
                lightweightNotice = mode === "restore"
                    ? text("wc2_lightweightRestoredUpgraded", "已恢复同名正式机构并升级「{name}」的 {count} 条常用单位记录。", { name: group.name, count: upgraded })
                    : mode === "history"
                        ? text("wc2_lightweightHistoryDone", "已将「{name}」的 {count} 条常用单位记录转入历史成员。", { name: group.name, count: upgraded })
                        : text("wc2_lightweightUpgraded", "已把「{name}」升级为正式机构，迁移 {count} 条常用单位记录。", { name: group.name, count: upgraded });
                lightweightNoticeError = false;
            } else if (failed > 0) {
                lightweightNotice = text("wc2_lightweightUpgradeFailed", "升级「{name}」失败：{error}", { name: group.name, error: lastError || "—" });
                lightweightNoticeError = true;
            }
            await Promise.all([refresh(), loadLightweightRoster()]);
        } finally {
            if (alive) upgradingLightweightKey = "";
        }
    }

    let activeOrgDocId = $state<string>("");
    let activeOrgMembers = $state<import("../../services/org").OrganizationMember[]>([]);
    let activeOrgMembersLoading = $state(false);
    let activeOrgMembersError = $state("");
    let selectedDept = $state("");

    $effect(() => {
        activeOrgDocId;
        untrack(() => { selectedDept = ""; });
    });

    /* 负责人识别收紧：排除「总经理助理 / 副总监 / 实习」等辅助、副职、实习角色，避免误标负责人。 */
    const isLeaderRole = (title: string) => {
        const value = title.trim();
        if (!value) return false;
        if (/(?:助理|实习|见习|秘书|干事|专员|协理|辅助)|副(?:总|经理|主管|总监|主任|负责人|校长|院长|会长|部长)/i.test(value)) return false;
        return /(?:总经理|经理|主管|总监|主任|负责人|Leader|CEO|CTO|COO|CFO|合伙人|校长|院长|会长|部长)/i.test(value);
    };

    const displayedMembers = $derived.by(() => {
        if (!selectedDept) return activeOrgMembers;
        return activeOrgMembers.filter((m) => (m.department?.trim() || "未分部门") === selectedDept);
    });

    $effect(() => {
        if (!activeOrgDocId && filteredOrgs.length > 0) {
            activeOrgDocId = filteredOrgs[0].docId;
        } else if (activeOrgDocId && !filteredOrgs.some((o) => o.docId === activeOrgDocId) && filteredOrgs.length > 0) {
            activeOrgDocId = filteredOrgs[0].docId;
        }
    });

    $effect(() => {
        revision;
        const docId = activeOrgDocId;
        if (!docId || typeof activeOrg?.listOrganizationMembers !== "function") {
            activeOrgMembers = [];
            activeOrgMembersError = "";
            return;
        }
        let cancelled = false;
        activeOrgMembersLoading = true;
        activeOrgMembersError = "";
        activeOrgMembers = [];
        activeOrg.listOrganizationMembers(docId).then((members) => {
            if (!cancelled) {
                activeOrgMembers = members;
                activeOrgMembersError = "";
                activeOrgMembersLoading = false;
            }
        }).catch((error) => {
            if (!cancelled) {
                activeOrgMembers = [];
                activeOrgMembersError = requestErrorMessage(error);
                activeOrgMembersLoading = false;
            }
        });
        return () => { cancelled = true; };
    });

    const activeSelectedOrg = $derived(filteredOrgs.find((o) => o.docId === activeOrgDocId) ?? null);
    const departmentStats = $derived.by(() => {
        if (!activeOrgMembers.length) return [];
        const counts = new Map<string, number>();
        for (const m of activeOrgMembers) {
            const dept = m.department?.trim() || "未分部门";
            counts.set(dept, (counts.get(dept) ?? 0) + 1);
        }
        return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
    });
</script>

<div class="lvct-orgs-view">
    <!-- 顶部组织概览与人脉指标条 -->
    {#if orgs.length > 0 && !errorText}
        <div class="lvct-orgs-overview-bar fn__flex" role="region" aria-label={text("orgsOverviewAria", "")}>
            <div class="lvct-orgs-overview-item">
                <span class="lvct-orgs-overview-num">{orgs.filter(o => !o.archived).length}</span>
                <span class="lvct-orgs-overview-label">{text("orgsOverviewActive", "")}</span>
            </div>
            <div class="lvct-orgs-overview-divider"></div>
            <div class="lvct-orgs-overview-item">
                <span class="lvct-orgs-overview-num">{totalActiveMembers}</span>
                <span class="lvct-orgs-overview-label">{text("orgsOverviewActiveMembers", "")}</span>
            </div>
            <div class="lvct-orgs-overview-divider"></div>
            <div class="lvct-orgs-overview-item">
                <span class="lvct-orgs-overview-num">{totalFormerMembers}</span>
                <span class="lvct-orgs-overview-label">{text("orgsOverviewFormerMembers", "")}</span>
            </div>
            {#if orgs.some(o => o.archived)}
                <div class="lvct-orgs-overview-divider"></div>
                <div class="lvct-orgs-overview-item">
                    <span class="lvct-orgs-overview-num">{orgs.filter(o => o.archived).length}</span>
                    <span class="lvct-orgs-overview-label">{text("orgsOverviewArchived", "")}</span>
                </div>
            {/if}
        </div>
    {/if}
    <div class="lvct-people__toolbar lvct-people__control-surface fn__flex">
        <span class="ft__smaller ft__on-surface">
            {#if loading || errorText}
                <span role="status">{text("orgsCountUnknown", "")}</span>
            {:else if organizationLoadingMore}
                <span role="status">{text("orgsLoadingMoreStatus", "", { n: orgs.length })}</span>
            {:else if organizationLoadError}
                <span role="alert">{text("orgsLoadMoreFailed", "", { error: organizationLoadError })}</span>
            {:else if organizationHasMore}
                <span role="status">{text("orgsHasMoreStatus", "", { n: orgs.length })}</span>
            {:else}
                {text("orgsViewSummary", "", { total: orgs.length, archived: orgs.filter((org) => org.archived).length })}
                {#if organizationFilterActive} · {text("orgsFilteredSummary", "", { shown: filteredOrgs.length })}{/if}
            {/if}
        </span>
        <span class="fn__flex-1"></span>
        <input
            class="b3-text-field lvct-orgs-view__filter"
            style="border-radius: var(--lv-r-pill, 9999px);"
            type="search"
            aria-label={text("orgsSearchLabel", "")}
            placeholder={text("orgsSearchPlaceholder", "")}
            bind:value={organizationQuery}
            disabled={loading || !!errorText}
            title={loading ? "组织列表正在读取，请稍候" : errorText ? "组织列表读取失败，请先重新加载" : undefined}
        />
        <select class="b3-select lvct-orgs-view__filter" style="border-radius: var(--lv-r-pill, 9999px);" aria-label={text("orgsStatusLabel", "")} bind:value={organizationStatus} disabled={loading || !!errorText}
            title={loading ? "组织列表正在读取，请稍候" : errorText ? "组织列表读取失败，请先重新加载" : undefined}>
            <option value="all">{text("orgsStatusAll", "")}</option>
            <option value="active">{text("orgsStatusActive", "")}</option>
            <option value="archived">{text("orgsStatusArchived", "")}</option>
        </select>
        {#if organizationFilterActive}
            <button type="button" class="b3-button b3-button--text" style="border-radius: var(--lv-r-pill, 9999px);" onclick={() => { organizationQuery = ""; organizationStatus = "all"; }}>
                {text("orgsClearFilters", "")}
            </button>
        {/if}
        <!-- B13.8：手动对账入口（外部编辑无通知时，打开时对账 + 手动刷新兜底） -->
        <button type="button" class="b3-button b3-button--text" style="border-radius: var(--lv-r-pill, 9999px);" onclick={() => void refresh()} disabled={loading}
            title={loading ? "组织列表正在读取，请稍候" : undefined}>
            {text("graphReload", "")}</button>
        <button type="button" class="b3-button b3-button--text" style="border-radius: var(--lv-r-pill, 9999px);" onclick={() => onOpenOrgManager()}>
            {text("orgsManage", "")}
        </button>
        {#if onCreateOrganization && !(filteredOrgs.length === 0 && !errorText && !loading && !organizationLoadError)}<button type="button" class="b3-button b3-button--primary" style="border-radius: var(--lv-r-pill, 9999px);" onclick={onCreateOrganization}><Plus size={15} />{text("orgsCreateFirst", "")}</button>{/if}
        {#if organizationLoadError}
            <button type="button" class="b3-button b3-button--text" onclick={retryRemainingOrganizations} disabled={organizationLoadingMore}
                title={organizationLoadingMore ? "组织列表正在继续读取，请稍候" : undefined}>
                {organizationLoadingMore ? "继续读取中…" : "继续读取"}
            </button>
        {/if}
    </div>

    {#if lightweightGroups.length > 0 || lightweightError || (lightweightLoading && rosterPeople.length === 0)}
        <section class="lvct-orgs-lightweight" aria-label={text("wc2_lightweightSectionAria", "待升级的常用单位")} style="margin: 10px 0; padding: 12px 14px; border: 1px solid var(--lvct-border-subtle); border-radius: var(--lvct-r-card, 16px); background: var(--lvct-bg-surface); display: flex; flex-direction: column; gap: 8px;">
            <div class="fn__flex" style="align-items: baseline; gap: 8px; flex-wrap: wrap;">
                <b style="display: inline-flex; align-items: center; gap: 5px;"><Sparkles size={14} strokeWidth={1.6} class="lvct-icon-inline" /> {text("wc2_lightweightTitle", "待升级的常用单位")}</b>
                <span class="ft__smaller ft__on-surface">{text("wc2_lightweightDesc", "常用单位只记在联系人档案中；升级后会建立正式机构并转为正式成员。")}</span>
            </div>
            {#if lightweightError}
                <p class="lvct-form__error" role="alert" style="margin: 0; display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
                    <span>{lightweightError}</span>
                    <button type="button" class="b3-button b3-button--outline b3-button--small" style="min-height: 44px;" onclick={() => void loadLightweightRoster()}>{text("commonRetry", "重试")}</button>
                </p>
            {/if}
            {#if lightweightNotice}
                <p class="ft__smaller" class:lvct-text-danger={lightweightNoticeError} role={lightweightNoticeError ? "alert" : "status"} style="margin: 0;">{lightweightNotice}</p>
            {/if}
            {#if lightweightLoading && rosterPeople.length === 0}
                <p class="ft__smaller ft__on-surface" role="status" style="margin: 0;">{text("wc2_lightweightLoading", "正在汇总常用单位…")}</p>
            {/if}
            {#each lightweightGroups as group (group.key)}
                <div class="lvct-orgs-lightweight__row" data-lightweight-key={group.key} style="display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; padding: 8px 10px; border-radius: var(--lvct-r-card, 12px); background: var(--lvct-bg-app, rgba(0, 0, 0, 0.02));">
                    <div style="min-width: 0; flex: 1 1 220px;">
                        <div class="fn__flex" style="align-items: center; gap: 6px; flex-wrap: wrap;">
                            <b>{group.name}</b>
                            <span class="lvct-chip lvct-chip--group">{text("wc2_lightweightPeopleChip", "{n} 位联系人", { n: group.peopleCount })}</span>
                            <span class="ft__smaller ft__on-surface">{text("wc2_lightweightRecordsChip", "{n} 条记录", { n: group.count })}</span>
                        </div>
                        <div class="ft__smaller ft__on-surface" style="overflow-wrap: anywhere;">
                            {group.entries.slice(0, 3).map(lightweightEntrySummary).join("；")}{#if group.entries.length > 3} {text("wc2_lightweightMore", "等 {n} 条", { n: group.entries.length })}{/if}
                        </div>
                        {#if group.archivedOrg}
                            <p class="ft__smaller lvct-text-danger" style="margin: 2px 0 0;">{text("wc2_lightweightArchivedHint", "同名正式机构「{name}」已归档，请选择恢复后升级或转入历史成员。", { name: group.archivedOrg.name })}</p>
                        {/if}
                    </div>
                    <div class="fn__flex" style="gap: 6px; flex-wrap: wrap; align-items: center;">
                        {#if group.archivedOrg}
                            <button type="button" class="b3-button b3-button--primary b3-button--small" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" disabled={Boolean(upgradingLightweightKey) || lightweightLoading} onclick={() => void upgradeLightweightGroup(group, "restore")}>
                                {upgradingLightweightKey === group.key ? text("commonSaving", "保存中…") : text("wc2_lightweightRestoreAndUpgrade", "恢复机构并升级")}
                            </button>
                            <button type="button" class="b3-button b3-button--outline b3-button--small" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" disabled={Boolean(upgradingLightweightKey) || lightweightLoading} onclick={() => void upgradeLightweightGroup(group, "history")}>
                                {text("wc2_lightweightAsHistory", "转入历史成员")}
                            </button>
                        {:else}
                            <button type="button" class="b3-button b3-button--primary b3-button--small" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" disabled={Boolean(upgradingLightweightKey) || lightweightLoading} title={text("wc2_lightweightUpgradeHint", "建立或复用同名正式机构，并把常用单位转为正式成员")} onclick={() => void upgradeLightweightGroup(group)}>
                                {upgradingLightweightKey === group.key ? text("commonSaving", "保存中…") : text("wc2_lightweightUpgrade", "一键升级为正式机构")}
                            </button>
                        {/if}
                    </div>
                </div>
            {/each}
        </section>
    {/if}

    {#if errorText}
        <ViewState error title={text("orgsLoadFailTitle", "")} description={errorText}>
            <button type="button" class="b3-button b3-button--outline" onclick={() => void refresh()}>{text("graphReload", "")}</button>
        </ViewState>
    {/if}
    {#if loading && orgs.length === 0 && !errorText}
        <ViewState loading title={text("orgsLoading", "")} />
    {:else if filteredOrgs.length === 0 && !errorText && !loading && organizationLoadError}
        <ViewState error title="组织列表读取未完成" description={`已读取 ${orgs.length} 个组织，后续读取失败：${organizationLoadError}`}>
            <button type="button" class="b3-button b3-button--outline" disabled={organizationLoadingMore}
                title={organizationLoadingMore ? "组织列表正在继续读取，请稍候" : undefined} onclick={retryRemainingOrganizations}>
                {organizationLoadingMore ? "正在继续读取…" : "继续读取"}
            </button>
        </ViewState>
    {:else if filteredOrgs.length === 0 && !errorText && !loading && !organizationLoadError && organizationFilterActive}
        <ViewState title={text("orgsNoMatchTitle", "")}
            description={text("orgsNoMatchDesc", "")}>
            <div style="display: flex; gap: 8px; justify-content: center; flex-wrap: wrap;">
                {#if onCreateOrganization}
                    <button type="button" class="b3-button b3-button--primary" onclick={onCreateOrganization}>
                        <Plus size={14} class="lvct-icon-inline" /> {organizationQuery.trim() ? `新建组织（${organizationQuery.trim()}）` : "新建组织"}
                    </button>
                {/if}
                <button type="button" class="b3-button b3-button--outline" onclick={() => { organizationQuery = ""; organizationStatus = "all"; }}>{text("orgsClearFilters", "")}</button>
            </div>
        </ViewState>
    {:else if filteredOrgs.length === 0 && !errorText && !loading && !organizationLoadError}
        <ViewState title={text("orgsEmptyTitle", "")}
            description={text("orgsEmptyDesc", "")}>
            <button type="button" class="b3-button b3-button--outline" onclick={() => onOpenOrgManager()}>{text("orgsManage", "")}</button>
            {#if onCreateOrganization}<button type="button" class="b3-button b3-button--primary" onclick={onCreateOrganization}>{text("orgsCreateFirst", "")}</button>{/if}
        </ViewState>
    {:else if filteredOrgs.length > 0}
        <div class="lvct-orgs-view__grid">
            {#each filteredOrgs as org (org.docId)}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div
                    class="lvct-orgs-view__card"
                    class:lvct-orgs-view__card--selected={activeOrgDocId === org.docId}
                    data-org-doc-id={org.docId}
                    class:lvct-orgs-view__card--archived={org.archived}
                    role="button"
                    tabindex="0"
                    aria-pressed={activeOrgDocId === org.docId}
                    onclick={() => void selectOrgCard(org.docId)}
                    onkeydown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void selectOrgCard(org.docId); } }}
                >
                    <div class="lvct-orgs-view__card-head">
                        {#if logoUrlOf(org) && failedLogoUrls[org.docId] !== logoUrlOf(org)}
                            <img class="lvct-orgs-view__card-logo" src={logoUrlOf(org)} alt="" width="40" height="40" loading="lazy" decoding="async" onerror={() => markLogoFailed(org.docId, logoUrlOf(org))} />
                        {:else}
                            <span class="lvct-orgs-view__card-icon" aria-hidden="true">{org.name.slice(0, 1)}</span>
                        {/if}
                        <b class="lvct-orgs-view__card-name" title={org.docId}>{org.name}{#if duplicateNames.has(org.name)}<small class="ft__smaller ft__on-surface-light font-weight-normal font-size-11" style="margin-left: 4px;">…{org.docId.slice(-6)}</small>{/if}</b>
                        {#if org.profile?.shortName}<span class="lvct-chip lvct-chip--group">{org.profile.shortName}</span>{/if}
                        {#if org.archived}<span class="lvct-chip lvct-chip--group">{text("orgArchivedTag", "")}</span>{/if}
                    </div>
                    {#if org.profile?.description}<p class="lvct-orgs-view__card-description">{org.profile.description}</p>{/if}
                    <div class="ft__smaller ft__on-surface">
                        {text("orgsCardMembers", "", { n: activeCountOf(org) })}
                        {#if formerCountOf(org) > 0}<span class="lvct-orgs-view__card-history"> · {formerCountOf(org)} {text("c3_1252_contacts_0180", "条历史")}</span>{/if}
                    </div>
                    <div class="lvct-orgs-view__card-actions">
                        <button type="button" class="b3-button b3-button--text" disabled={loading || !!errorText}
                            title={loading ? "组织列表正在读取，请稍候" : errorText ? "组织列表读取失败，请先重新加载" : undefined}
                            onclick={() => onOpenOrgManager(org.docId)}>
                            {text("orgsManageOrg", "")}</button>
                        {#if duplicateNames.has(org.name)}
                            <button type="button" class="b3-button b3-button--text" disabled={loading || !!errorText}
                                title={text("wc2_orgMergeOpenHint", "同名组织可合并重复项：迁移成员并归档副组织")}
                                onclick={() => onOpenOrgManager(org.docId)}>
                                {text("wc2_orgMergeOpen", "合并重复")}</button>
                        {/if}
                        {#if onEditOrganization}<button type="button" class="b3-button b3-button--text" disabled={loading || !!errorText}
                            title={loading ? "组织列表正在读取，请稍候" : errorText ? "组织列表读取失败，请先重新加载" : undefined}
                            onclick={() => onEditOrganization?.(org.docId)}>
                            {text("orgsEditProfile", "")}</button>{/if}
                        {#if onOpenPeople}<button type="button" class="b3-button b3-button--text" disabled={loading || !!errorText}
                            title="在名册中筛选属于该组织的成员"
                            onclick={() => {
                                const memberDocIds = org.memberships.map((m) => m.personDocId);
                                const label = duplicateNames.has(org.name)
                                    ? text("orgFilterDisambigLabel", "", { name: org.name, id: org.docId.slice(-6) })
                                    : text("orgFilterLabel", "", { name: org.name });
                                onOpenPeople?.({ workQuery: org.name, memberDocIds, label });
                            }}>
                            <Users size={13} /> {text("orgsViewMembers", "")}</button>{/if}
                        {#if onOpenGraphOrg}<button type="button" class="b3-button b3-button--text" disabled={loading || !!errorText}
                            title="在关系图谱中聚焦该组织的人脉网络"
                            onclick={() => onOpenGraphOrg?.(org.docId)}>
                            <Network size={13} /> {text("orgsViewGraph", "")}</button>{/if}
                        {#if activeOrg?.openDoc}<button type="button" class="b3-button b3-button--text" disabled={loading || !!errorText}
                            title="在思源笔记中打开该组织的实体文档，撰写会议记录与组织随笔（右键呼出原生菜单）"
                            onclick={() => activeOrg.openDoc?.(org.docId)}
                            oncontextmenu={(e) => { e.preventDefault(); void activeOrg.openDocMenu?.(org.docId, e); }}>
                            <ExternalLink size={13} /> {text("detailOpenDoc", "")}</button>{/if}
                    </div>
                </div>
            {/each}
        </div>

        <!-- 下半区：选定组织架构与成员全貌工作台看板，彻底消除空白大框 -->
        {#if activeSelectedOrg}
            <div class="lvct-home__card lvct-orgs-cockpit" bind:this={cockpitElement} role="region" aria-label="选定组织架构全景">
                <div class="lvct-orgs-cockpit__header">
                    <div class="lvct-orgs-cockpit__title-wrap">
                        <span class="lvct-orgs-cockpit__tag" style="display: inline-flex; align-items: center;"><Building2 size={13} class="lvct-icon-inline" /> {text("c3_1254_contacts_org_038", "组织人脉全貌")}</span>
                        <h4>{activeSelectedOrg.name}</h4>
                        <span class="lvct-text-muted font-size-12">
                            {#if activeOrgMembersLoading}
                                {text("c3_1254_contacts_org_039", "（正在读取成员…）")}
                            {:else if activeOrgMembersError}
                                {text("c3_1254_contacts_org_040", "（成员读取失败）")}
                            {:else}
                                {text("c3_1254_contacts_org_041", "（共")} {activeOrgMembers.length} {text("c3_1254_contacts_org_042", "名成员）")}
                            {/if}
                        </span>
                    </div>
                    <div class="lvct-orgs-cockpit__actions">
                        {#if activeOrg?.openDoc}
                            <button
                                type="button"
                                class="b3-button b3-button--text b3-button--small"
                                onclick={() => activeOrg.openDoc?.(activeSelectedOrg.docId)}
                                oncontextmenu={(e) => { e.preventDefault(); void activeOrg.openDocMenu?.(activeSelectedOrg.docId, e); }}
                                title="在思源笔记中打开该组织的实体文档（右键呼出原生菜单）"
                            >
                                <ExternalLink size={13} class="lvct-icon-inline" /> {text("c3_1254_contacts_org_043", "打开文档 >")}
                            </button>
                        {/if}
                        <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => onOpenOrgManager(activeSelectedOrg.docId)}>
                            {text("c3_1254_contacts_org_044", "管理架构 >")}
                        </button>
                        {#if onOpenPeople}
                            <button
                                type="button"
                                class="b3-button b3-button--text b3-button--small"
                                onclick={() => {
                                    const memberDocIds = activeSelectedOrg.memberships.map((m) => m.personDocId);
                                    onOpenPeople?.({ workQuery: activeSelectedOrg.name, memberDocIds, label: `组织 · ${activeSelectedOrg.name}` });
                                }}
                            >
                                {text("c3_1254_contacts_org_045", "在名册中筛选 >")}
                            </button>
                        {/if}
                    </div>
                </div>

                <!-- 部门分布胶囊栏（点击按部门筛选） -->
                {#if departmentStats.length > 0}
                    <div class="lvct-orgs-cockpit__depts">
                        <span class="lvct-text-muted font-size-11">{text("c3_1254_contacts_org_046", "部门导航：")}</span>
                        <button
                            type="button"
                            class="b3-chip font-size-11"
                            class:b3-chip--primary={selectedDept === ""}
                            onclick={() => (selectedDept = "")}
                        >
                            {text("graphTimelineAll", "全部")} <b>{activeOrgMembers.length}</b>
                        </button>
                        {#each departmentStats as dept (dept.name)}
                            <button
                                type="button"
                                class="b3-chip font-size-11"
                                class:b3-chip--primary={selectedDept === dept.name}
                                onclick={() => (selectedDept = selectedDept === dept.name ? "" : dept.name)}
                            >
                                {dept.name} <b style="margin-left: 2px;">{dept.count}</b>
                            </button>
                        {/each}
                    </div>
                {/if}

                <!-- 成员小网格 -->
                {#if activeOrgMembersLoading}
                    <div class="ft__smaller ft__on-surface">{text("c3_1254_contacts_org_047", "正在加载组织成员架构…")}</div>
                {:else if activeOrgMembersError}
                    <div class="lvct-inline-error" role="alert">
                        {text("c3_1254_contacts_org_048", "成员读取失败，结果尚未核实：")}{activeOrgMembersError}
                    </div>
                {:else if displayedMembers.length > 0}
                    <div class="lvct-orgs-cockpit__members">
                        {#each displayedMembers as member (member.id)}
                            {@const leader = isLeaderRole(member.title)}
                            <!-- svelte-ignore a11y_click_events_have_key_events -->
                            <div
                                class="lvct-orgs-cockpit__member-item"
                                role="button"
                                tabindex="0"
                                onclick={() => onOpenPerson?.(member.personDocId)}
                                onkeydown={(e) => { if (e.key === "Enter" || e.key === " ") onOpenPerson?.(member.personDocId); }}
                                style="cursor: pointer;"
                                title={`点击查看 ${member.personName} 的人物详情`}
                            >
                                <span class="lvct-orgs-cockpit__avatar">
                                    {member.personName.slice(0, 1)}
                                </span>
                                <div class="lvct-orgs-cockpit__member-info">
                                    <div class="fn__flex" style="align-items: center; gap: 4px;">
                                        <b>{member.personName}</b>
                                        {#if leader}
                                            <span class="lvct-chip font-size-10" style="padding: 0 4px; background: var(--lv-heat-cool-soft); color: var(--lv-heat-cool); font-weight: 600;">{text("c3_1254_contacts_org_049", "负责人")}</span>
                                        {/if}
                                    </div>
                                    <span class="lvct-text-muted font-size-11">
                                        {[member.department, member.title].filter(Boolean).join(" · ") || (member.status === "active" ? "在职" : "曾任")}
                                    </span>
                                </div>
                                <span class="lvct-orgs-cockpit__status" class:lvct-orgs-cockpit__status--active={member.status === "active"}>
                                    {member.status === "active" ? "在职" : "已离开"}
                                </span>
                            </div>
                        {/each}
                    </div>
                {:else}
                    <p class="ft__smaller ft__on-surface">{text("c3_1254_contacts_org_050", "该部门暂无成员，点击上方「全部」查看其他成员。")}</p>
                {/if}
            </div>
        {/if}
    {/if}
</div>
