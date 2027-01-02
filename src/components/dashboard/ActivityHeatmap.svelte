<script lang="ts">
    import { onDestroy, tick, untrack } from "svelte";
    import type { ActivityHeatmapData, HeatmapDay } from "../../domain/activity-heatmap.ts";
    import { translateText } from "../../domain/translation";
    import { resolvePortalRoot } from "../../libs/core/lv-window-bus";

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
    const WEEKDAY_FULL = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

    /** 读屏用完整日期标签：空日期必须可听到「无记录」，未来日期明确不可选。 */
    function dayAriaLabel(day: HeatmapDay, weekdayIndex: number): string {
        const weekday = WEEKDAY_FULL[weekdayIndex] ?? "";
        if (day.isFuture) return `${day.dateKey} ${weekday}：未来日期，无记录`;
        const names = day.personNames && day.personNames.length > 0
            ? `（${day.personNames.join("、")}${day.peopleCount > day.personNames.length ? ` 等 ${day.peopleCount} 人` : ""}）`
            : "";
        if (day.count === 0) return `${day.dateKey} ${weekday}：无记录`;
        return `${day.dateKey} ${weekday}：${day.count} 次互动${names}`;
    }

    /** 默认 roving 停靠点：最近一个非未来日期（避免落在未来占位格）。 */
    function findInitialCell(input: ActivityHeatmapData): { row: number; col: number } {
        for (let col = input.weeks.length - 1; col >= 0; col--) {
            for (let row = 0; row < 7; row++) {
                const day = input.weeks[col]?.[row];
                if (day && !day.isFuture) return { row, col };
            }
        }
        return { row: 0, col: 0 };
    }

    const initialCell = untrack(() => findInitialCell(data));
    let activeRow = $state(initialCell.row);
    let activeCol = $state(initialCell.col);
    let gridEl = $state<HTMLElement | null>(null);

    let hoveredDay = $state<HeatmapDay | null>(null);
    let tooltipEl = $state<HTMLElement | null>(null);
    let tooltipCoords = $state<{ left: number; top: number } | null>(null);

    function handleCellEnter(day: HeatmapDay, event: MouseEvent | FocusEvent | PointerEvent | Event, force = false) {
        if (day.isFuture && !force) return;
        const target = event.currentTarget as HTMLElement;
        if (!target) return;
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

    /** 触屏点击格子时直接展示当日提示（不依赖 hover），并继续保留日期下钻。 */
    function handleCellPointerDown(day: HeatmapDay, event: PointerEvent) {
        if (event.pointerType === "mouse") return;
        handleCellEnter(day, event, true);
    }

    function handleCellClick(day: HeatmapDay, event: MouseEvent, canSelect: boolean) {
        handleCellEnter(day, event, true);
        if (canSelect) onSelectDate?.(day.dateKey);
    }

    function focusHeatCell(row: number, col: number): void {
        activeRow = row;
        activeCol = col;
        void tick().then(() => {
            const target = gridEl?.querySelector<HTMLElement>(
                `[data-heat-row="${row}"][data-heat-col="${col}"]`,
            );
            target?.focus();
        });
    }

    /** 整张热力图仅一个 Tab 停靠点：方向键按周/星期移动，Home/End 到当前星期行首尾，Ctrl+Home/End 到全表首尾。 */
    function handleGridKeydown(event: KeyboardEvent): void {
        const target = event.target as HTMLElement | null;
        const rowAttr = target?.dataset.heatRow;
        const colAttr = target?.dataset.heatCol;
        if (rowAttr === undefined || colAttr === undefined) return;
        let row = Number(rowAttr);
        let col = Number(colAttr);
        if (!Number.isFinite(row) || !Number.isFinite(col)) return;
        const maxRow = 6;
        const maxCol = Math.max(0, data.weeks.length - 1);
        switch (event.key) {
            case "ArrowRight":
                col = Math.min(maxCol, col + 1);
                break;
            case "ArrowLeft":
                col = Math.max(0, col - 1);
                break;
            case "ArrowDown":
                row = Math.min(maxRow, row + 1);
                break;
            case "ArrowUp":
                row = Math.max(0, row - 1);
                break;
            case "Home":
                if (event.ctrlKey || event.metaKey) {
                    row = 0;
                    col = 0;
                } else {
                    col = 0;
                }
                break;
            case "End":
                if (event.ctrlKey || event.metaKey) {
                    row = maxRow;
                    col = maxCol;
                } else {
                    col = maxCol;
                }
                break;
            default:
                return;
        }
        event.preventDefault();
        event.stopPropagation();
        focusHeatCell(row, col);
    }

    /** 热力图提示浮层迁入 body：祖先弹窗的 transform/filter 会让 fixed 定位偏移。 */
    function portalTooltip(node: HTMLElement) {
        if (typeof document === "undefined") return;
        const portalRoot = resolvePortalRoot(node);
        if (!portalRoot) return;
        portalRoot.appendChild(node);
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
                {#each data.months as m (m.label + ":" + m.weekIndex)}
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

            <div
                class="lvct-heatmap__grid"
                role="grid"
                aria-label="年度每日互动记录"
                aria-rowcount={7}
                aria-colcount={Math.max(1, data.weeks.length)}
                tabindex="-1"
                bind:this={gridEl}
                onkeydown={handleGridKeydown}
            >
                {#each WEEKDAY_FULL as _weekday, rowIndex (rowIndex)}
                    <div class="lvct-heatmap__row" role="row" aria-rowindex={rowIndex + 1}>
                        {#each data.weeks as week, weekIndex (weekIndex)}
                            {@const day = week[rowIndex]}
                            {#if day}
                                {@const canSelect = !day.isFuture && day.count > 0}
                                <button
                                    type="button"
                                    role="gridcell"
                                    class="lvct-heatmap__cell lvct-heatmap__cell--lvl-{day.level}"
                                    class:lvct-heatmap__cell--future={day.isFuture}
                                    data-heat-row={rowIndex}
                                    data-heat-col={weekIndex}
                                    title={dayTooltip(day)}
                                    aria-label={dayAriaLabel(day, rowIndex)}
                                    aria-colindex={weekIndex + 1}
                                    aria-disabled={!canSelect}
                                    tabindex={rowIndex === activeRow && weekIndex === activeCol ? 0 : -1}
                                    onclick={(e) => handleCellClick(day, e, canSelect)}
                                    onpointerdown={(e) => handleCellPointerDown(day, e)}
                                    ontouchstart={(e) => { if (!("PointerEvent" in window)) handleCellEnter(day, e, true); }}
                                    onmouseenter={(e) => handleCellEnter(day, e)}
                                    onmouseleave={handleCellLeave}
                                    onfocus={(e) => {
                                        activeRow = rowIndex;
                                        activeCol = weekIndex;
                                        handleCellEnter(day, e);
                                    }}
                                    onblur={handleCellLeave}
                                ></button>
                            {/if}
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
                <div class="lvct-heatmap__tooltip-status">{text("c3_1254_contacts_c4_031", "无交往记录")}</div>
            {:else}
                <div class="lvct-heatmap__tooltip-headline">
                    <b>{hoveredDay.count} {text("reviewHeroUnit", "次互动")}</b> · {hoveredDay.peopleCount} {text("c3_1254_contacts_c4_032", "位联系人")}
                </div>
                {#if hoveredDay.personNames && hoveredDay.personNames.length > 0}
                    <div class="lvct-heatmap__tooltip-names">
                        {#each hoveredDay.personNames as name (name)}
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
