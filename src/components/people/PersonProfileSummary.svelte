<script lang="ts">
    import type { PersonProfile } from "../../domain/people-profiles";
    import { profileText } from "../../domain/people-profiles";
    import { translateText } from "../../domain/translation";
    import { getContactsI18nMessages } from "../../shared/i18n-runtime";
    let { profile, compact = false, hideEmpty = false, plain = false }: { profile?: PersonProfile; compact?: boolean; hideEmpty?: boolean; plain?: boolean } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(getContactsI18nMessages(), key, fallback, values));
    const plainLine = $derived.by(() => {
        if (!profile) return "";
        const placeholders = new Set(["未填写", "尚未核实", "组织归属尚未核实", "称谓尚未核实", "请先设置本人"]);
        return (["work", "education", "relationship"] as const)
            .map((key) => profileText(profile, key).trim())
            .filter((value) => value && !placeholders.has(value))
            .join(" · ");
    });
    const compactRows = $derived.by(() => {
        if (!profile) return [];
        const fields = [
            { key: "family", label: "家庭" }, { key: "work", label: "工作单位" },
            { key: "education", label: "学校" }, { key: "relationship", label: "与我的关系" },
            ...(hideEmpty ? [{ key: "unspecified" as const, label: "其他组织" }] : []),
        ] as const;
        const rows = fields.flatMap(({ key, label }) => {
            if (hideEmpty && profile.affiliations.state === "unknown" && key !== "relationship") {
                return key === "family" ? [{ label: "组织归属", value: profileText(profile, key) }] : [];
            }
            const value = profileText(profile, key);
            return hideEmpty && value === "未填写" ? [] : [{ label, value }];
        });
        if (hideEmpty && profile.affiliations.state === "known") {
            const { history = [], unresolved = [] } = profile.affiliations.value;
            if (history.length) rows.push({ label: "历史组织", value: `${history.length} 条经历，详情可查看` });
            if (unresolved.length) rows.push({ label: "待核对组织", value: `${unresolved.length} 条，详情可核对` });
        }
        return rows;
    });
</script>

{#if profile}
    {#if compact}
        {#if plain}
            {#if plainLine}
                <span class="lvct-profile-summary lvct-profile-summary--compact lvct-profile-summary--plain" aria-label="组织成员与本人称谓资料">
                    <span class="lvct-profile-summary__plain" title={plainLine}>{plainLine}</span>
                </span>
            {/if}
        {:else}
        <span class="lvct-profile-summary lvct-profile-summary--compact" aria-label="组织成员与本人称谓资料">
            {#each compactRows as row (row.label)}
                <span title={`${row.label}：${row.value}`}>
                    <b>{row.label}：</b>{row.value}
                </span>
            {/each}
            {#if hideEmpty && compactRows.length === 0}<span>{text("c3_1254_contacts_c2_132", "资料待补充")}</span>{/if}
        </span>
        {/if}
    {:else}
    <dl class="lvct-profile-summary" aria-label="组织成员与本人称谓资料">
        <div><dt>{text("c3_personDetailFamily", "家庭")}</dt><dd>{profileText(profile, "family")}</dd></div>
        <div><dt>{text("orgAffiliationWork", "工作单位")}</dt><dd>{profileText(profile, "work")}</dd></div>
        <div><dt>{text("orgAffiliationEducation", "学校")}</dt><dd>{profileText(profile, "education")}</dd></div>
        <div><dt>{text("formRelationLabel", "与我的关系")}</dt><dd>{profileText(profile, "relationship")}</dd></div>
    </dl>
    {/if}
{/if}

<style>
    .lvct-profile-summary {
        margin: var(--lvct-sp-2) 0;
        padding: 12px 14px;
        background: var(--lvct-bg-surface);
        border: 1px solid var(--lvct-color-border-200);
        border-radius: var(--lvct-r-card, 14px);
        box-shadow: 0 1px 4px rgba(28, 24, 21, 0.03);
        color: var(--lvct-text-2);
        font-size: var(--lvct-fs-caption);
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
        gap: 8px 16px;
    }
    .lvct-profile-summary div { display: flex; gap: 8px; margin: 0; align-items: baseline; }
    .lvct-profile-summary dt { flex: 0 0 70px; color: var(--lvct-text-3); font-weight: 500; }
    .lvct-profile-summary dd { margin: 0; min-width: 0; overflow-wrap: anywhere; color: var(--lvct-text-1); font-weight: 550; }
    .lvct-profile-summary--compact {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px;
        max-width: 100%;
        margin: 0;
        padding: 0;
        background: transparent;
        border: none;
        border-radius: 0;
        box-shadow: none;
        vertical-align: middle;
    }
    .lvct-profile-summary--compact > span {
        display: inline-flex;
        align-items: center;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: min(100%, 260px);
        font-size: 12px;
        line-height: 1.5;
        padding: 2px 8px;
        border-radius: var(--lv-r-pill, 9999px);
        background: var(--lvct-surface-inset);
        border: 1px solid var(--lvct-border-subtle);
        color: var(--lvct-text-2);
        box-sizing: border-box;
    }
    .lvct-profile-summary--plain {
        display: block;
        min-width: 0;
        max-width: 100%;
        padding: 0;
        margin: 0;
        background: transparent;
        border: 0;
        border-radius: 0;
        box-shadow: none;
    }
    .lvct-profile-summary--plain > .lvct-profile-summary__plain {
        display: block;
        max-width: 100%;
        padding: 0;
        margin: 0;
        background: transparent;
        border: 0;
        border-radius: 0;
        color: var(--lvct-text-3);
        font-size: 12px;
        font-weight: 400;
        line-height: 1.45;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
</style>
