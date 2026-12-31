<script lang="ts">
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { onMount, onDestroy } from "svelte";
    /** 交往回顾报表（F12）：区间互动统计与明细，只读投影；可解释口径，无评分 */
    import { monthToDateRange } from "../../domain/review-report";
    import type { ReviewRange, ReviewReport } from "../../domain/review-report";
    import { toLocalDateKey } from "../../domain/interactions";
    import ViewState from "../ViewState.svelte";
    import StatusNotice from "../StatusNotice.svelte";
    import { useCloseGuard } from "../close-guard";
    import { translateText } from "../../domain/translation";
    import { safeDocTitleFromHPath } from "../../libs/lv-notice-kit";
    import type { AuditModuleKey, AuditModuleResult, AuditIssue, AuditIssueKind, HealthAuditReport } from "../../domain/health-audit";

    let {
        i18n,
        buildReport,
        buildAuditReport,
        retryFailedAuditModules,
        onOpenPeople,
        createDocReport,
        onOpenDoc,
    }: {
        i18n?: Readonly<Record<string, string>>;
        buildReport?: (range: ReviewRange) => Promise<ReviewReport>;
        buildAuditReport?: (previous?: HealthAuditReport) => Promise<HealthAuditReport>;
        retryFailedAuditModules?: (report: HealthAuditReport) => Promise<HealthAuditReport>;
        onOpenPeople?: (focus: { itemIds?: readonly string[]; memberDocIds?: readonly string[]; label: string }) => void;
        createDocReport?: (range: ReviewRange) => Promise<{ docId: string; hpath: string } | null>;
        onOpenDoc?: (docId: string) => void;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let mode: "month" | "30" | "90" | "custom" = $state("month");
    let customFrom = $state("");
    let customTo = $state("");
    let report: ReviewReport | null = $state(null);
    let loading = $state(true);
    let errorText = $state("");
    let showEntries = $state(false);
    let creatingDoc = $state(false);
    let createError = $state("");
    let createdDocInfo: { docId: string; hpath: string } | null = $state(null);

    async function handleCreateDoc() {
        if (!createDocReport || !report || creatingDoc) return;
        creatingDoc = true;
        createError = "";
        try {
            const range = currentRange();
            if (mode === "custom" && range.from && range.to && range.from > range.to) {
                createError = text("wb2_reviewRangeInvalid", "开始日期不能晚于结束日期，请调整区间后重试。");
                return;
            }
            const res = await createDocReport(range);
            if (!alive) return;
            if (!res) {
                createError = text("reviewCreateDocFailed", "沉淀文档失败，请检查笔记本设置后重试。");
                return;
            }
            createdDocInfo = res;
        } catch (error) {
            if (alive) createError = requestErrorMessage(error);
        } finally {
            if (alive) creatingDoc = false;
        }
    }
    let request = 0;
    let auditReport: HealthAuditReport | null = $state(null);
    let auditLoading = $state(false);
    let auditErrorText = $state("");
    let auditRequest = 0;
    let auditPreviewIssue: AuditIssue | null = $state(null);
    let alive = true;
    const auditJumpLabels: Partial<Record<AuditIssueKind, string>> = {
        missingPhone: "缺电话", missingBirthday: "缺生日", missingContact: "缺全部联系方式",
        noGroupNoTags: "无分组且无标签", suspiciousBirthday: "可疑生日", danglingRelation: "悬空关系", longInactive: "长期无互动",
    };
    onDestroy(() => {
        alive = false;
        request += 1;
        auditRequest += 1;
    });
    useCloseGuard({
        busy: () => loading || auditLoading,
        dirty: () => false,
    });

    const todayKey = toLocalDateKey(new Date());

    function currentRange(): ReviewRange {
        if (mode === "month") return monthToDateRange(todayKey);
        if (mode === "30") return { from: shift(todayKey, -29), to: todayKey };
        if (mode === "90") return { from: shift(todayKey, -89), to: todayKey };
        return { from: customFrom, to: customTo };
    }
    function shift(dateKey: string, days: number): string {
        const [year, month, day] = dateKey.split("-").map(Number);
        const date = new Date(year, month - 1, day + days);
        const pad = (value: number) => String(value).padStart(2, "0");
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }

    async function load() {
        if (!buildReport) return;
        const current = ++request;
        loading = true;
        errorText = "";
        try {
            const range = currentRange();
            if (mode === "custom" && (!range.from || !range.to)) {
                if (current === request) { report = null; loading = false; }
                return;
            }
            if (mode === "custom" && range.from > range.to) {
                if (current === request) {
                    report = null;
                    loading = false;
                    errorText = text("wb2_reviewRangeInvalid", "开始日期不能晚于结束日期，请调整区间后重试。");
                }
                return;
            }
            const result = await buildReport(range);
            if (current === request) report = result;
        } catch (error) {
            if (current === request) errorText = requestErrorMessage(error);
        } finally {
            if (current === request) loading = false;
        }
    }

    async function loadAudit() {
        if (!buildAuditReport || auditLoading) return;
        const current = ++auditRequest;
        auditLoading = true;
        auditErrorText = "";
        try {
            const result = await buildAuditReport(auditReport ?? undefined);
            if (alive && current === auditRequest) { auditReport = result; auditPreviewIssue = null; }
        } catch (error) {
            if (current === auditRequest) auditErrorText = requestErrorMessage(error);
        } finally {
            if (current === auditRequest) auditLoading = false;
        }
    }

    async function retryFailedAudit() {
        if (!auditReport || !retryFailedAuditModules || auditLoading) return;
        if (!Object.values(auditReport.modules).some((module) => module.state === "failed")) return;
        auditLoading = true;
        auditErrorText = "";
        const current = ++auditRequest;
        try {
            const result = await retryFailedAuditModules(auditReport);
            if (alive && current === auditRequest) { auditReport = result; auditPreviewIssue = null; }
        } catch (error) {
            if (alive && current === auditRequest) auditErrorText = requestErrorMessage(error);
        } finally {
            if (alive && current === auditRequest) auditLoading = false;
        }
    }

    function moduleLabel(module: AuditModuleKey): string {
        return {
            roster: "名册",
            interactions: "互动",
            followUps: "跟进",
            organizationMembers: "组织成员",
            selfIdentity: "本人身份",
        }[module];
    }

    function moduleStateLabel(module: AuditModuleResult): string {
        if (module.state === "failed") return module.readStatus === "bad_json"
            ? text("wb2_reviewBadJson", "失败 · 数据文件损坏")
            : text("wb2_reviewReadFailed", "失败 · 读取失败");
        if (module.state === "unknown") return module.readStatus === "timed_out" ? "未知 · 超时" : "未知 · 未核实";
        return module.readStatus === "not_found" ? "已核实 · 未发现" : "成功 · 已核实";
    }

    function moduleDescription(module: AuditModuleResult): string {
        if (module.message) return module.message;
        if (module.readStatus === "not_found") return "读取成功，当前没有该模块数据；这不是读取故障。";
        return `已读取 ${module.count} 项，结果可用于本次体检。`;
    }

    onMount(() => {
        if (buildAuditReport) {
            loading = false;
            void loadAudit();
        } else {
            void load();
        }
    });

    const deltaLabel = $derived.by(() => {
        if (!report) return "";
        if (report.delta > 0) return text("reviewDeltaMore", "比上一周期多 {n} 次", { n: report.delta });
        if (report.delta < 0) return text("reviewDeltaLess", "比上一周期少 {n} 次", { n: Math.abs(report.delta) });
        return text("reviewDeltaFlat", "与上一周期持平");
    });
    const summaryLine = $derived.by(() => {
        if (!report) return "";
        const top = report.topPeople[0];
        const topText = top ? text("reviewTopSentence", "最常联系：{name}（{count} 次）。", { name: top.name || text("reviewUnknownPerson", "（未知名下人物）"), count: top.count }) : "";
        return text("reviewLine", "本周期与 {people} 位联系人互动 {total} 次（{activities} 场活动），{delta}。{top}", {
            people: report.contactedPeople,
            total: report.total,
            activities: report.activities,
            delta: deltaLabel,
            top: topText,
        });
    });
    const sourceLabels: Record<string, string> = $derived.by(() => ({
        manual: text("reviewSourceManual", "手动记录"),
        diary: text("reviewSourceDiary", "笔记捕获"),
        api: text("reviewSourceApi", "外部联动"),
    }));
</script>

<div class="lvct-form lvct-review">
    {#if buildAuditReport}
        <StatusNotice message={auditErrorText ? `资料体检读取失败：${auditErrorText}` : ""} error {i18n} />
        {#if auditLoading}
            <ViewState compact loading title="正在读取体检模块" />
        {:else if auditErrorText && !auditReport}
            <ViewState compact error title="资料体检无法核实" description="读取故障未被当作空结果，请修复后重新运行。" />
            <div class="lvct-review__section">
                <button type="button" class="b3-button b3-button--outline" onclick={loadAudit}>{text("c3_1254_contacts_c4_001", "重新读取体检")}</button>
            </div>
        {:else if auditReport}
            <div class="lvct-review__section">
                <b>{text("c3_1254_contacts_c4_002", "资料体检")}</b>
                <p class="ft__smaller ft__on-surface">{text("wb2_reviewAuditReadOnly", "只读检查，不会写入或修改任何数据；修复预览仅展示范围，确认前零写入。")}</p>
                <button type="button" class="b3-button b3-button--outline" onclick={loadAudit} disabled={auditLoading}>{text("c3_1254_contacts_c4_003", "重新核实全部模块")}</button>
                {#if retryFailedAuditModules && Object.values(auditReport.modules).some((module) => module.state === "failed")}
                    <button type="button" class="b3-button b3-button--text" onclick={retryFailedAudit} disabled={auditLoading}>{text("c3_1254_contacts_c4_004", "只重试失败模块")}</button>
                {/if}
            </div>
            {#each Object.values(auditReport.modules) as module (module.module)}
                <section class="lvct-review__section" data-health-module={module.module}>
                    <div class="lvct-between">
                        <b>{moduleLabel(module.module)}</b>
                        <span class="lvct-chip" class:lvct-chip--success={module.state === "success"} class:lvct-chip--error={module.state === "failed"} class:lvct-chip--warning={module.state === "unknown"}>{moduleStateLabel(module)}</span>
                    </div>
                    <p class="ft__smaller ft__on-surface">{moduleDescription(module)}</p>
                    {#if module.state === "unknown"}
                        <p class="ft__smaller ft__on-surface">{text("c3_1254_contacts_c4_005", "本模块未核实，不能显示为正常空态。")}</p>
                    {/if}
                    {#if module.stale}<p class="ft__smaller ft__on-surface">{text("c3_1254_contacts_c4_006", "以下为上次已核实问题，本次故障期间保留，当前仍待复核。")}</p>{/if}
                    {#if module.issues.length > 0}
                        <ul class="lvct-settings__missing">
                            {#each module.issues as issue (issue.kind)}
                                <li>
                                    <div class="ft__smaller ft__on-surface">{issue.samples.length > 0 ? issue.samples.join("、") : "已定位对象"}</div>
                                    <div>{issue.reason}</div>
                                    <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 6px;">
                                        <button type="button" class="b3-button b3-button--text" onclick={() => (auditPreviewIssue = issue)}>{text("c3_1254_contacts_c4_007", "预览修复范围")}</button>
                                        {#if onOpenPeople && auditJumpLabels[issue.kind] && !module.stale && module.state === "success"}
                                            <button type="button" class="b3-button b3-button--text" onclick={() => onOpenPeople?.({ itemIds: issue.itemIds, label: auditJumpLabels[issue.kind]! })}>{text("c3_1254_contacts_c4_008", "查看这")} {issue.itemIds.length} {text("stripAvatarFallbackPerson", "人")}</button>
                                            <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={() => onOpenPeople?.({ itemIds: issue.itemIds, label: `直达修复 · ${auditJumpLabels[issue.kind]}` })}>{text("wb2_reviewJumpFix", "直达修补")}</button>
                                        {/if}
                                    </div>
                                </li>
                            {/each}
                        </ul>
                    {:else if module.state === "success" && module.readStatus !== "not_found"}
                        <p class="ft__smaller ft__on-surface">{text("c3_1254_contacts_c4_009", "本模块未发现体检问题。")}</p>
                    {/if}
                </section>
            {/each}
            {#if auditPreviewIssue}
                {@const previewLabels = auditPreviewIssue.samples.length > 0 ? auditPreviewIssue.samples : []}
                {@const previewTotal = auditPreviewIssue.repair.targetIds.length}
                <div class="lvct-review__section" role="status">
                    <b>{text("c3_1254_contacts_c4_010", "修复预览：")}{auditPreviewIssue.repair.action}</b>
                    <p class="ft__smaller ft__on-surface">{text("wb2_reviewPreviewSummary", "共涉及 {count} 项；{impact} 确认前不会写入任何数据。", { count: previewTotal, impact: auditPreviewIssue.repair.impact })}</p>
                    {#if previewLabels.length > 0}
                        <ul class="lvct-audit-preview-targets">
                            {#each previewLabels as label, idx (label + ":" + idx)}
                                <li>
                                    <span>{label}</span>
                                    <div style="display: flex; gap: 4px;">
                                        {#if onOpenPeople && auditPreviewIssue.itemIds && auditPreviewIssue.itemIds[idx]}
                                            <button type="button" class="b3-button b3-button--small b3-button--outline" onclick={() => onOpenPeople?.({ itemIds: [auditPreviewIssue!.itemIds[idx]], label: text("wb2_reviewPatchLabel", "修补 · {label}", { label }) })}>{text("wb2_reviewJumpFix", "直达修补")}</button>
                                        {/if}
                                        {#if onOpenDoc && auditPreviewIssue.repair.targetDocIds && auditPreviewIssue.repair.targetDocIds[idx]}
                                            <button type="button" class="b3-button b3-button--small b3-button--text" onclick={() => onOpenDoc?.(auditPreviewIssue!.repair.targetDocIds![idx])}>{text("wb2_reviewOpenDoc", "打开原文")}</button>
                                        {/if}
                                    </div>
                                </li>
                            {/each}
                        </ul>
                        {#if previewTotal > previewLabels.length}
                            <p class="ft__smaller ft__on-surface">{text("wb2_reviewPreviewRest", "其余 {count} 项可在下方一键直达全部待修补联系人。", { count: previewTotal - previewLabels.length })}</p>
                        {/if}
                    {:else}
                        <p class="ft__smaller ft__on-surface">{text("wb2_reviewPreviewEmpty", "涉及 {count} 项，可通过下方按钮直达处理。", { count: previewTotal })}</p>
                    {/if}
                    {#if auditPreviewIssue.repair.targetDocIds?.length}
                        <p class="ft__smaller ft__on-surface">{text("wb2_reviewPreviewDocs", "涉及 {count} 份原文档，可在下方逐项打开。", { count: auditPreviewIssue.repair.targetDocIds.length })}</p>
                    {/if}
                    <div style="display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap;">
                        {#if onOpenPeople && auditPreviewIssue.itemIds && auditPreviewIssue.itemIds.length > 0}
                            <button type="button" class="b3-button b3-button--primary b3-button--small" onclick={() => onOpenPeople?.({ itemIds: auditPreviewIssue!.itemIds, label: `批量修补 · ${auditJumpLabels[auditPreviewIssue!.kind] || auditPreviewIssue!.repair.action}` })}>{text("c3_1254_contacts_c4_011", "一键直达全部待修补联系人 (")}{auditPreviewIssue.itemIds.length})</button>
                        {/if}
                        <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (auditPreviewIssue = null)}>{text("c3_1254_contacts_c4_012", "关闭预览")}</button>
                    </div>
                </div>
            {/if}
            {#if auditReport.issues.length === 0 && Object.values(auditReport.modules).every((module) => module.state === "success")}
                <p class="ft__smaller ft__on-surface">{text("c3_1254_contacts_c4_013", "所有模块均已核实，未发现资料质量问题。")}</p>
            {:else if Object.values(auditReport.modules).some((module) => module.state !== "success")}
                <p class="ft__smaller ft__on-surface">{text("c3_1254_contacts_c4_014", "报告仍有模块失败或未知，不能据此判定没有问题。")}</p>
            {/if}
        {:else}
            <ViewState compact title="尚未生成体检报告" description="读取完成后才会显示模块结果。" />
        {/if}
    {:else}
    <div class="lvct-review__range">
        <select class="b3-select" style="border-radius: var(--lv-r-pill, 9999px);" aria-label={text("reviewRangeLabel", "统计区间")} bind:value={mode} onchange={() => load()}>
            <option value="month">{text("reviewRangeMonth", "本月")}</option>
            <option value="30">{text("reviewRange30", "最近 30 天")}</option>
            <option value="90">{text("reviewRange90", "最近 90 天")}</option>
            <option value="custom">{text("reviewRangeCustom", "自定义")}</option>
        </select>
        {#if mode === "custom"}
            <input type="date" class="b3-text-field" style="border-radius: var(--lv-r-pill, 9999px);" aria-label={text("reviewFrom", "报表开始日期")} bind:value={customFrom} onchange={() => load()} />
            <span class="ft__on-surface">~</span>
            <input type="date" class="b3-text-field" style="border-radius: var(--lv-r-pill, 9999px);" aria-label={text("reviewTo", "报表结束日期")} bind:value={customTo} onchange={() => load()} />
        {/if}
    </div>

    <StatusNotice message={errorText ? text("reviewFail", "报表生成失败：{msg}", { msg: errorText }) : ""} error {i18n} />

    {#if loading}
        <ViewState compact loading title={text("reviewLoading", "正在生成报表")} />
    {:else if errorText && !report}
        <ViewState compact error title={text("reviewErrorTitle", "交往回顾读取失败")} description={errorText}>
            <button type="button" class="b3-button b3-button--outline" onclick={load}>{text("reviewRetry", "重试读取报表")}</button>
        </ViewState>
    {:else if !report}
        <ViewState compact title={text("reviewPickRange", "选择区间后生成报表")} description={text("reviewPickRangeDesc", "选择「自定义」并填写起止日期，即可生成本区间回顾。")} />
    {:else}
        {#if errorText}
            <p class="ft__smaller ft__on-surface">{text("c3_1254_contacts_c4_015", "当前展示上次成功生成的报表，本次所选区间仍待核实。")}</p>
            <button type="button" class="b3-button b3-button--outline" onclick={load}>{text("reviewRetry", "重试读取报表")}</button>
        {/if}
        <div class="lvct-review__hero">
            <b class="lvct-review__big">{report.total}</b>
            <span>{text("reviewHeroUnit", "次互动")} · {deltaLabel}</span>
        </div>
        <p class="lvct-review__line">{summaryLine}</p>
        <div class="lvct-review__grid">
            <div class="lvct-review__cell"><b>{report.activities}</b><span>{text("reviewActivities", "同场活动")}</span></div>
            <div class="lvct-review__cell"><b>{report.contactedPeople}</b><span>{text("reviewPeople", "联系人数")}</span></div>
            <div class="lvct-review__cell"><b>{report.bySource.manual}</b><span>{sourceLabels.manual}</span></div>
            <div class="lvct-review__cell"><b>{report.bySource.diary}</b><span>{sourceLabels.diary}</span></div>
            <div class="lvct-review__cell"><b>{report.bySource.api}</b><span>{sourceLabels.api}</span></div>
        </div>

        {#if report.total > 0}
            {@const manualPct = Math.round((report.bySource.manual / report.total) * 100)}
            {@const diaryPct = Math.round((report.bySource.diary / report.total) * 100)}
            {@const apiPct = Math.max(0, 100 - manualPct - diaryPct)}
            <div class="lvct-review__ratio-bar" role="progressbar" aria-label="互动来源比例">
                {#if manualPct > 0}
                    <div class="lvct-review__ratio-seg lvct-review__ratio-seg--manual" style={`width:${manualPct}%`} title={`手动记录: ${report.bySource.manual} 次 (${manualPct}%)`}></div>
                {/if}
                {#if diaryPct > 0}
                    <div class="lvct-review__ratio-seg lvct-review__ratio-seg--diary" style={`width:${diaryPct}%`} title={`笔记捕获: ${report.bySource.diary} 次 (${diaryPct}%)`}></div>
                {/if}
                {#if apiPct > 0}
                    <div class="lvct-review__ratio-seg lvct-review__ratio-seg--api" style={`width:${apiPct}%`} title={`外部联动: ${report.bySource.api} 次 (${apiPct}%)`}></div>
                {/if}
            </div>
        {/if}

        {#if report.topPeople.length > 0}
            <div class="lvct-review__section">
                <b>{text("reviewTopTitle", "最常联系 Top {n}", { n: report.topPeople.length })}</b>
                <ol class="lvct-review__top">
                    {#each report.topPeople as item (item.personDocId)}
                        <li class="lvct-review__top-item">
                            <span>{item.name || text("reviewUnknownPerson", "（未知名下人物）")} · <b>{item.count}</b> {text("heatmapTimesUnit", "次")}</span>
                            {#if onOpenPeople && item.name}
                                <button
                                    type="button"
                                    class="b3-button b3-button--text b3-button--small"
                                    onclick={() => onOpenPeople?.({ memberDocIds: [item.personDocId], label: `最常联系 · ${item.name}` })}
                                >{text("c3_1254_contacts_c4_016", "在名册中查看")}</button>
                            {/if}
                        </li>
                    {/each}
                </ol>
            </div>
        {/if}

        <div class="lvct-review__section">
            <button type="button" class="b3-button b3-button--outline" aria-expanded={showEntries} onclick={() => (showEntries = !showEntries)}>
                {showEntries ? text("reviewToggleHide", "收起明细") : text("reviewToggleShow", "查看明细（{n} 条）", { n: report.entries.length })}
            </button>
            {#if showEntries}
                <div class="lvct-detail__timeline" style="margin-top: 8px;">
                    {#each report.entries as entry (entry.eventId)}
                        <div class="lvct-detail__timeline-row">
                            <span class="ft__on-surface">{entry.localDate}</span>
                            <span class="lvct-detail__timeline-note">{entry.personName || text("reviewUnknownPerson", "（未知名下人物）")} · {entry.note || text("reviewEntryInteraction", "互动")}</span>
                            <span class="lvct-detail__timeline-source">{sourceLabels[entry.source] ?? entry.source}</span>
                            {#if entry.groupSize > 1}<span class="lvct-chip">{text("reviewGroupSize", "{n} 人同场", { n: entry.groupSize })}</span>{/if}
                        </div>
                    {/each}
                </div>
            {/if}
        </div>

        {#if createDocReport}
            <div class="lvct-review__section" style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; margin-top: 8px; padding-top: 10px; border-top: 1px solid var(--lvct-border-subtle);">
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <button
                        type="button"
                        class="b3-button b3-button--primary"
                        style="border-radius: var(--lv-r-pill, 9999px);"
                        disabled={creatingDoc || !report}
                        onclick={handleCreateDoc}
                    >
                        {creatingDoc ? "正在沉淀文档…" : "沉淀为思源文档 ↗"}
                    </button>
                    {#if createdDocInfo}
                        <span class="ft__smaller" style="color: var(--lvct-success, #16a34a);">
                            {text("c3_1254_contacts_c4_017", "已生成《")}{safeDocTitleFromHPath(createdDocInfo.hpath)}》
                            {#if onOpenDoc}
                                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => onOpenDoc?.(createdDocInfo!.docId)}>{text("detailOpenInMainEditor", "在主编辑器打开 ↗")}</button>
                            {/if}
                        </span>
                    {/if}
                </div>
                {#if createError}<p class="lvct-form__error" role="alert">{createError}</p>{/if}
            </div>
        {/if}

        <p class="ft__smaller ft__on-surface">
            {text("reviewScopeNote", "口径说明：人物互动条数按每人每条事件计；同场活动按场合去重，多人同场不重复计为多场；手工记录各自成次。所有数字可从互动记录直接数出，不含关系评分。")}
        </p>
    {/if}
    {/if}
</div>
