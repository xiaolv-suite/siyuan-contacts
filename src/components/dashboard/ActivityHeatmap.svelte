<script lang="ts">
    import { onDestroy, tick } from "svelte";
    import type { ActivityHeatmapData, HeatmapDay } from "../../domain/activity-heatmap.ts";
    import { translateText } from "../../domain/translation";

    let {
        data,
        i18n,
        onSelectDate,
    }: {
        data: ActivityHeatmapData;
        i18n?: Readonly<Record<string, string>>;
        onSelectDate?: (dateKey: string) => void;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    function dayTooltip(day: HeatmapDay): string {
        if (day.isFuture) return `${day.dateKey}（未来日期）`;
        if (day.count === 0) return `${day.dateKey}：无互动记录`;
        const names = day.personNames && day.personNames.length > 0
            ? `（${day.personNames.join("、")}${day.peopleCount > day.personNames.length ? ` 等 ${day.peopleCount} 人` : ""}）`
            : "";
        return `${day.dateKey}：${day.count} 次互动${names}`;
    }

    const WEEKDAY_LABELS = ["一", "", "三", "", "五", "", "日"];

    let hoveredDay = $state<HeatmapDay | null>(null);
    let tooltipEl = $state<HTMLElement | null>(null);
    let tooltipCoords = $state<{ left: number; top: number } | null>(null);

    function handleCellEnter(day: HeatmapDay, event: MouseEvent | FocusEvent) {
        if (day.isFuture) return;
        const target = event.currentTarget as HTMLElement;
        const rect = target.getBoundingClientRect();
        hoveredDay = day;
        const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
        const vh = typeof window !== "undefined" ? window.innerHeight : 720;
        const estW = 200;
        const estH = 72;
        const rawLeft = rect.left + rect.width / 2 - estW / 2;
        const left = Math.max(12, Math.min(vw - estW - 12, rawLeft));
        const top = rect.top >= estH + 16
            ? rect.top - estH - 8
            : Math.min(vh - estH - 12, rect.bottom + 8);
        tooltipCoords = {
            left: Math.round(left),
            top: Math.round(top),
        };
        void tick().then(() => {
            if (!tooltipEl || hoveredDay !== day) return;
            const tipRect = tooltipEl.getBoundingClientRect();
            const curVw = window.innerWidth || vw;
            const curVh = window.innerHeight || vh;
            const clampedLeft = Math.max(12, Math.min(curVw - tipRect.width - 12, rect.left + rect.width / 2 - tipRect.width / 2));
            const clampedTop = rect.top >= tipRect.height + 16
                ? rect.top - tipRect.height - 8
                : Math.min(curVh - tipRect.height - 12, rect.bottom + 8);
            tooltipCoords = {
                left: Math.round(clampedLeft),
                top: Math.round(clampedTop),
            };
        });
    }

    function handleCellLeave() {
        hoveredDay = null;
        tooltipCoords = null;
    }

    /** 热力图提示浮层迁入 body：祖先弹窗的 transform/filter 会让 fixed 定位偏移。 */
    function portalTooltip(node: HTMLElement) {
        if (typeof document === "undefined" || !document.body) return;
        document.body.appendChild(node);
        node.classList.add("lvct-popover-portal");
        return {
            destroy() {
                node.remove();
            },
        };
    }

    onDestroy(() => {
        handleCellLeave();
    });
</script>

<div class="lvct-heatmap" role="region" aria-label="年度人脉交往活跃热力图" style={`--lvct-heatmap-weeks: ${data.weeks.length}`}>
    <div class="lvct-heatmap__summary fn__flex">
        <span class="lvct-heatmap__stat-item">
            {text("heatmapActiveDays", "年度活跃")} <b>{data.activeDays}</b> {text("heatmapDaysUnit", "天")}
        </span>
        <span class="lvct-heatmap__divider">·</span>
        <span class="lvct-heatmap__stat-item">
            {text("heatmapTotalEvents", "累计记录")} <b>{data.totalEvents}</b> {text("heatmapTimesUnit", "次")}
        </span>
        <span class="lvct-heatmap__divider">·</span>
        <span class="lvct-heatmap__stat-item">
            {text("heatmapCurrentStreak", "当前连续")} <b>{data.currentStreak}</b> {text("heatmapDaysUnit", "天")}
        </span>
        {#if data.longestStreak > 0}
            <span class="lvct-heatmap__divider">·</span>
            <span class="lvct-heatmap__stat-item">
                {text("heatmapLongestStreak", "最长连续")} <b>{data.longestStreak}</b> {text("heatmapDaysUnit", "天")}
            </span>
        {/if}
    </div>

    <div class="lvct-heatmap__scroll-container">
        <!-- 月份刻度栏 -->
        <div class="lvct-heatmap__months">
            <div class="lvct-heatmap__weekday-spacer"></div>
            <div class="lvct-heatmap__months-track">
                {#each data.months as m}
                    <span
                        class="lvct-heatmap__month-label"
                        style={`grid-column-start: ${m.weekIndex + 1}`}
                    >
                        {m.label}
                    </span>
                {/each}
            </div>
        </div>

        <!-- 星期指示与热力矩阵 -->
        <div class="lvct-heatmap__body">
            <div class="lvct-heatmap__weekdays" aria-hidden="true">
                {#each WEEKDAY_LABELS as label, i (i)}
                    <span class="lvct-heatmap__weekday">{label}</span>
                {/each}
            </div>

            <div class="lvct-heatmap__grid" role="grid" aria-label="年度每日互动记录">
                {#each data.weeks as week, wIndex (wIndex)}
                    <div class="lvct-heatmap__col" role="row">
                        {#each week as day (day.dateKey)}
                            <button
                                type="button"
                                class="lvct-heatmap__cell lvct-heatmap__cell--lvl-{day.level}"
                                class:lvct-heatmap__cell--future={day.isFuture}
                                title={dayTooltip(day)}
                                aria-label={dayTooltip(day)}
                                disabled={day.isFuture || day.count === 0}
                                onclick={() => onSelectDate?.(day.dateKey)}
                                onmouseenter={(e) => handleCellEnter(day, e)}
                                onmouseleave={handleCellLeave}
                                onfocus={(e) => handleCellEnter(day, e)}
                                onblur={handleCellLeave}
                            ></button>
                        {/each}
                    </div>
                {/each}
            </div>
        </div>
    </div>

    <!-- 底部图例 -->
    <div class="lvct-heatmap__footer fn__flex">
        <span class="ft__smaller ft__on-surface">{data.startDate} ~ {data.endDate}</span>
        <div class="lvct-heatmap__legend fn__flex">
            <span class="ft__smaller ft__on-surface">{text("heatmapLess", "较少")}</span>
            <span class="lvct-heatmap__cell lvct-heatmap__cell--lvl-0 lvct-heatmap__legend-cell"></span>
            <span class="lvct-heatmap__cell lvct-heatmap__cell--lvl-1 lvct-heatmap__legend-cell"></span>
            <span class="lvct-heatmap__cell lvct-heatmap__cell--lvl-2 lvct-heatmap__legend-cell"></span>
            <span class="lvct-heatmap__cell lvct-heatmap__cell--lvl-3 lvct-heatmap__legend-cell"></span>
            <span class="lvct-heatmap__cell lvct-heatmap__cell--lvl-4 lvct-heatmap__legend-cell"></span>
            <span class="ft__smaller ft__on-surface">{text("heatmapMore", "频繁")}</span>
        </div>
    </div>

    {#if hoveredDay && tooltipCoords}
        <div
            bind:this={tooltipEl}
            use:portalTooltip
            class="lvct-heatmap__tooltip lvct-popover-portal"
            style={`position: fixed; left: ${tooltipCoords.left}px; top: ${tooltipCoords.top}px;`}
            role="tooltip"
        >
            <div class="lvct-heatmap__tooltip-date">{hoveredDay.dateKey}</div>
            {#if hoveredDay.count === 0}
                <div class="lvct-heatmap__tooltip-status">无交往记录</div>
            {:else}
                <div class="lvct-heatmap__tooltip-headline">
                    <b>{hoveredDay.count} 次互动</b> · {hoveredDay.peopleCount} 位联系人
                </div>
                {#if hoveredDay.personNames && hoveredDay.personNames.length > 0}
                    <div class="lvct-heatmap__tooltip-names">
                        {#each hoveredDay.personNames as name}
                            <span class="lvct-heatmap__tooltip-chip">{name}</span>
                        {/each}
                        {#if hoveredDay.peopleCount > hoveredDay.personNames.length}
                            <span class="lvct-heatmap__tooltip-more">+{hoveredDay.peopleCount - hoveredDay.personNames.length}</span>
                        {/if}
                    </div>
                {/if}
            {/if}
        </div>
    {/if}
</div>
