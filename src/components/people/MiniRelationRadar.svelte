<script module lang="ts">
    let radarGradientSeq = 0;
</script>

<script lang="ts">
    import type { ContactSummary } from "../../domain/person";
    import { computeRadarPositions, countHiddenRadarNodes } from "../../domain/radar-topology.ts";
    import {
        relationClosenessLabel,
        relationEdgeKey,
        relationEdgeTypeLabel,
        type RelationEdgeMeta,
    } from "../../domain/relation-meta.ts";
    import { Sparkles } from "@lucide/svelte";

    let {
        current,
        related = [],
        relationMeta = {},
        onNavigate,
        text = (_key: string, fallback: string, values?: Record<string, string | number>) =>
            fallback.replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? `{${name}}`)),
    }: {
        current: ContactSummary;
        related: readonly ContactSummary[];
        relationMeta?: Readonly<Record<string, RelationEdgeMeta>>;
        onNavigate: (person: ContactSummary) => void;
        text?: (key: string, fallback: string, values?: Record<string, string | number>) => string;
    } = $props();

    let hoveredIndex = $state<number | null>(null);

    const width = 400;
    const height = 260;
    const centerX = 200;
    const centerY = 130;
    const radius = 86;

    const positions = $derived(computeRadarPositions(related.length, width, height, radius));
    const hiddenCount = $derived(countHiddenRadarNodes(related.length, positions.length));
    const gradientId = `lvct-radar-glow-${++radarGradientSeq}`;
    const regionAriaLabel = $derived(
        text("c3_radarRegionAria", "以 {name} 为核心的关系雷达（{count} 位关联联系人）", {
            name: current.name,
            count: related.length,
        }),
    );
    const mobileListAriaLabel = $derived(
        text("c3_radarMobileListAria", "{name} 的关联联系人列表", { name: current.name }),
    );
    const nodes = $derived.by(() => {
        return positions.map((pos) => {
            const person = related[pos.index];
            const meta = relationMeta[relationEdgeKey(current.docId, person.docId)];
            const metaLabel = [
                meta?.type ? relationEdgeTypeLabel(meta.type) : "",
                meta?.closeness ? relationClosenessLabel(meta.closeness) : "",
            ].filter(Boolean).join(" · ");
            const ariaLabel = text("c3_radarNodeAria", "查看关联联系人 {name}{meta}", {
                name: person.name,
                meta: metaLabel ? `（${metaLabel}）` : "",
            });
            return {
                ...pos,
                person,
                metaLabel,
                ariaLabel,
            };
        });
    });
</script>

<div class="lvct-radar-container" role="region" aria-label={regionAriaLabel}>
    <svg viewBox={`0 0 ${width} ${height}`} class="lvct-radar-svg" role="group" aria-label={regionAriaLabel}>
        <title>{regionAriaLabel}</title>
        <defs>
            <radialGradient id={gradientId} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="var(--lv-brand, #ea580c)" stop-opacity="0.12" />
                <stop offset="100%" stop-color="var(--lv-brand, #ea580c)" stop-opacity="0" />
            </radialGradient>
        </defs>

        <!-- 背景轨道光晕与同心圆 -->
        <circle cx={centerX} cy={centerY} r={radius + 20} fill={`url(#${gradientId})`} aria-hidden="true" />
        <circle cx={centerX} cy={centerY} r={radius} fill="none" stroke="var(--lvct-border-subtle)" stroke-dasharray="3,3" stroke-width="1.2" aria-hidden="true" />
        <circle cx={centerX} cy={centerY} r={radius / 2} fill="none" stroke="var(--lvct-border-subtle)" stroke-dasharray="2,2" stroke-width="0.8" opacity="0.6" aria-hidden="true" />

        <!-- 连线 -->
        {#each nodes as node (node.person.itemId)}
            {@const isHovered = hoveredIndex === node.index}
            <line
                x1={centerX}
                y1={centerY}
                x2={node.x}
                y2={node.y}
                stroke={isHovered ? "var(--lv-brand, #ea580c)" : "var(--lvct-border-subtle)"}
                stroke-width={isHovered ? "2" : "1.2"}
                stroke-opacity={isHovered ? "0.9" : "0.6"}
                aria-hidden="true"
            />
        {/each}

        <!-- 周围节点 -->
        {#each nodes as node (node.person.itemId)}
            {@const isHovered = hoveredIndex === node.index}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <g
                class="lvct-radar-node"
                role="button"
                tabindex="0"
                aria-label={node.ariaLabel}
                style="cursor: pointer;"
                onmouseenter={() => (hoveredIndex = node.index)}
                onmouseleave={() => (hoveredIndex = null)}
                onfocus={() => (hoveredIndex = node.index)}
                onblur={() => (hoveredIndex = null)}
                onclick={() => onNavigate(node.person)}
                onkeydown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onNavigate(node.person); } }}
            >
                <circle
                    cx={node.x}
                    cy={node.y}
                    r={isHovered ? "18" : "16"}
                    fill="var(--lvct-bg-elevated)"
                    stroke={isHovered ? "var(--lv-brand, #ea580c)" : "var(--lvct-border-subtle)"}
                    stroke-width={isHovered ? "2.5" : "1.5"}
                />
                <text
                    x={node.x}
                    y={node.y + 4}
                    text-anchor="middle"
                    fill="var(--lvct-text-1)"
                    font-size="12"
                    font-weight="600"
                    pointer-events="none"
                    aria-hidden="true"
                >
                    {node.person.name.slice(0, 1)}
                </text>
                <text
                    x={node.x}
                    y={node.y > centerY ? node.y + 24 : node.y - 21}
                    text-anchor="middle"
                    fill={isHovered ? "var(--lv-brand, #ea580c)" : "var(--lvct-text-2)"}
                    font-size="12"
                    font-weight={isHovered ? "600" : "400"}
                    pointer-events="none"
                    aria-hidden="true"
                >
                    {node.person.name}
                </text>
                {#if node.metaLabel}
                    <text
                        x={node.x}
                        y={node.y > centerY ? node.y + 39 : node.y - 35}
                        text-anchor="middle"
                        fill="var(--lvct-text-3)"
                        font-size="12"
                        font-weight={500}
                        pointer-events="none"
                        aria-hidden="true"
                    >
                        {node.metaLabel}
                    </text>
                {/if}
            </g>
        {/each}

        <!-- 中心人物节点 -->
        <g class="lvct-radar-center" aria-hidden="true">
            <circle
                cx={centerX}
                cy={centerY}
                r="24"
                fill="var(--lv-brand, #ea580c)"
                stroke="var(--lvct-bg-surface, #ffffff)"
                stroke-width="2"
            />
            <text
                x={centerX}
                y={centerY + 5}
                text-anchor="middle"
                fill="var(--lvct-on-accent)"
                font-size="14"
                font-weight="700"
                pointer-events="none"
            >
                {current.name.slice(0, 1)}
            </text>
            <text
                x={centerX}
                y={centerY + 38}
                text-anchor="middle"
                fill="var(--lvct-text-1)"
                font-size="12"
                font-weight="600"
                pointer-events="none"
            >
                {current.name} {text("c3_1254_contacts_radar_core", "(核心)")}
            </text>
        </g>
    </svg>

    <!-- 窄屏/移动端可读视图（确保 ≥12px 字号与 ≥44px 触控目标） -->
    <div class="lvct-radar-mobile" role="list" aria-label={mobileListAriaLabel}>
        <div class="lvct-radar-mobile__core">
            <span class="lvct-radar-mobile__avatar" aria-hidden="true">{current.name.slice(0, 1)}</span>
            <span class="lvct-radar-mobile__core-name">{current.name} {text("c3_1254_contacts_radar_core", "(核心)")}</span>
        </div>
        <div class="lvct-radar-mobile__nodes">
            {#each nodes as node (node.person.itemId)}
                <div class="lvct-radar-mobile__item" role="listitem">
                    <button
                        type="button"
                        class="lvct-radar-mobile__btn"
                        aria-label={node.ariaLabel}
                        onclick={() => onNavigate(node.person)}
                    >
                        <span class="lvct-radar-mobile__node-avatar" aria-hidden="true">{node.person.name.slice(0, 1)}</span>
                        <span class="lvct-radar-mobile__node-text">
                            <span class="lvct-radar-mobile__node-name">{node.person.name}</span>
                            {#if node.metaLabel}
                                <span class="lvct-radar-mobile__node-meta">{node.metaLabel}</span>
                            {/if}
                        </span>
                    </button>
                </div>
            {/each}
        </div>
    </div>

    <div class="lvct-radar-hint ft__smaller ft__on-surface">
        <Sparkles size={12} strokeWidth={1.6} aria-hidden="true" style="color: var(--lvct-accent-text, #4756bc); flex-shrink: 0;" />
        <span>{text("c3_1254_contacts_radar_hint", "提示：点击雷达网络中的任一节点，可平滑穿透至该好友详情档案")}</span>
    </div>
    {#if hiddenCount > 0}
        <div class="lvct-radar-more ft__smaller ft__on-surface" role="status">
            {text("wb1_radarMoreHint", "+{n} 更多相关人未在雷达中展示", { n: hiddenCount })}
        </div>
    {/if}
</div>

<style>
    .lvct-radar-container {
        display: flex;
        flex-direction: column;
        align-items: center;
        background: var(--lvct-bg-elevated);
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 16px);
        box-shadow: 0 1px 4px rgba(28, 24, 21, 0.03);
        padding: 8px 12px;
        margin-bottom: 12px;
    }
    .lvct-radar-svg {
        width: 100%;
        max-width: 400px;
        height: auto;
        overflow: visible;
        user-select: none;
    }
    .lvct-radar-node {
        transition: transform var(--lvct-dur-fast) var(--lvct-ease);
        outline: none;
    }
    .lvct-radar-node:focus-visible circle {
        stroke: var(--lv-brand, #ea580c);
        stroke-width: 3;
    }
    .lvct-radar-mobile {
        display: none;
        width: 100%;
        flex-direction: column;
        gap: 8px;
        margin-bottom: 6px;
    }
    .lvct-radar-mobile__core {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 6px 10px;
        border-radius: var(--lv-r-md, 10px);
        background: var(--lvct-bg-surface);
        border: 1px solid var(--lvct-border-subtle);
        font-size: 13px;
        font-weight: 600;
        color: var(--lvct-text-1);
    }
    .lvct-radar-mobile__avatar {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        border-radius: 9999px;
        background: var(--lv-brand, #ea580c);
        color: var(--lvct-on-accent);
        font-size: 13px;
        font-weight: 700;
        flex-shrink: 0;
    }
    .lvct-radar-mobile__core-name {
        font-size: 13px;
        line-height: 1.4;
    }
    .lvct-radar-mobile__nodes {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        width: 100%;
    }
    .lvct-radar-mobile__item {
        flex: 1 1 140px;
        min-width: 0;
    }
    .lvct-radar-mobile__btn {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        min-height: 44px;
        padding: 6px 10px;
        border-radius: var(--lv-r-md, 10px);
        border: 1px solid var(--lvct-border-subtle);
        background: var(--lvct-bg-surface);
        color: var(--lvct-text-1);
        font-size: 13px;
        text-align: left;
        cursor: pointer;
    }
    .lvct-radar-mobile__btn:focus-visible {
        outline: 2px solid var(--lv-brand, #ea580c);
        outline-offset: 2px;
    }
    .lvct-radar-mobile__node-avatar {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 26px;
        height: 26px;
        border-radius: 9999px;
        background: var(--lvct-bg-elevated);
        border: 1px solid var(--lvct-border-subtle);
        color: var(--lvct-text-1);
        font-size: 12px;
        font-weight: 600;
        flex-shrink: 0;
    }
    .lvct-radar-mobile__node-text {
        display: flex;
        flex-direction: column;
        min-width: 0;
    }
    .lvct-radar-mobile__node-name {
        font-size: 13px;
        font-weight: 600;
        line-height: 1.35;
        color: var(--lvct-text-1);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .lvct-radar-mobile__node-meta {
        font-size: 12px;
        line-height: 1.35;
        color: var(--lvct-text-3);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .lvct-radar-hint {
        text-align: center;
        margin-top: 2px;
        margin-bottom: 6px;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        font-size: 12px;
        line-height: 1.4;
    }
    .lvct-radar-more {
        margin: -2px 0 6px;
        text-align: center;
        font-size: 12px;
        line-height: 1.4;
    }
    @media (max-width: 640px) {
        .lvct-radar-svg {
            display: none;
        }
        .lvct-radar-mobile {
            display: flex;
        }
    }
</style>
