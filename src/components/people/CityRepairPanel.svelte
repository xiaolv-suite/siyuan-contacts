<script lang="ts">
    /**
     * 设置页 · 住址城市自查与修正（位于 contacts-lowfreq 分包内）：
     * 只读扫描已保存的常住地城市与新结构解析结果的差异；用户逐条/批量确认后才写回（写前基线核对 + 写后回读校验）。
     */
    import { onDestroy } from "svelte";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { translateText } from "../../domain/translation";
    import type { ContactsPluginFacade } from "../../types";
    import type { ContactsSettings } from "../../domain/model";
    import type { ContactLocation } from "../../domain/china-regions";
    import type { CityRepairApplyAction, CityRepairCandidate } from "../../domain/city-repair";
    import { applyCityRepairChange, loadCityRepairCandidates, type CityRepairApplyResult } from "../../services/city-repair";
    import RegionPicker from "./RegionPicker.svelte";

    let { facade, settings, i18n, onBusyChange = () => {} }: {
        facade: ContactsPluginFacade;
        settings: ContactsSettings;
        i18n?: Readonly<Record<string, string>>;
        onBusyChange?: (busy: boolean) => void;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let candidates: CityRepairCandidate[] | null = $state(null);
    let choices: Record<string, { action: CityRepairApplyAction; repicked?: ContactLocation }> = $state({});
    let results: Record<string, CityRepairApplyResult> = $state({});
    let scanning = $state(false);
    let applying = $state(false);
    let errorText: string = $state("");
    let alive = true;
    let generation = 0;
    const busy = $derived(scanning || applying);

    onDestroy(() => { alive = false; generation += 1; onBusyChange(false); });

    $effect(() => { onBusyChange(busy); });

    async function scan(): Promise<void> {
        if (busy) return;
        const request = ++generation;
        scanning = true;
        errorText = "";
        try {
            const list = await loadCityRepairCandidates(settings);
            if (!alive || request !== generation) return;
            candidates = list;
            results = {};
            choices = Object.fromEntries(list.map((item) => [item.docId, { action: item.suggestedAction }]));
        } catch (err) {
            if (alive && request === generation) errorText = requestErrorMessage(err);
        } finally {
            if (alive && request === generation) scanning = false;
        }
    }

    function choiceOf(candidate: CityRepairCandidate): { action: CityRepairApplyAction; repicked?: ContactLocation } {
        return choices[candidate.docId] ?? { action: candidate.suggestedAction };
    }

    function setAction(candidate: CityRepairCandidate, action: CityRepairApplyAction): void {
        if (busy) return;
        const current = choiceOf(candidate);
        choices = { ...choices, [candidate.docId]: { action, ...(action === "repick" && current.repicked ? { repicked: current.repicked } : {}) } };
    }

    function setRepicked(candidate: CityRepairCandidate, next: ContactLocation | undefined): void {
        if (busy) return;
        choices = { ...choices, [candidate.docId]: { action: "repick", ...(next ? { repicked: next } : {}) } };
    }

    const pendingCandidates = $derived.by(() => {
        if (!candidates) return [];
        return candidates.filter((c) => {
            if (results[c.docId]?.status === "applied") return false;
            const choice = choiceOf(c);
            if (choice.action === "repick" && !choice.repicked) return false;
            return true;
        });
    });

    const report = $derived.by(() => {
        const list = Object.values(results);
        return {
            total: list.length,
            applied: list.filter((r) => r.status === "applied").length,
            stale: list.filter((r) => r.status === "stale").length,
            failed: list.filter((r) => r.status === "failed").length,
            unknown: list.filter((r) => r.status === "unknown").length,
        };
    });

    async function applySelected(): Promise<void> {
        if (busy || !candidates) return;
        const targets = pendingCandidates;
        if (targets.length === 0) return;
        const request = ++generation;
        applying = true;
        errorText = "";
        const nextResults: Record<string, CityRepairApplyResult> = { ...results };
        try {
            for (const candidate of targets) {
                if (!alive || request !== generation) return;
                const choice = choiceOf(candidate);
                if (choice.action === "repick" && !choice.repicked) continue;
                const result = await applyCityRepairChange(facade, settings, candidate, choice.action, choice.repicked);
                nextResults[candidate.docId] = result;
                if (alive && request === generation) results = { ...nextResults };
                // 未知/失败结果不自动重试，后续项继续独立处理
            }
        } catch (err) {
            if (alive && request === generation) errorText = requestErrorMessage(err);
        } finally {
            if (alive && request === generation) applying = false;
        }
    }

    function statusLabel(result: CityRepairApplyResult): string {
        if (result.status === "applied") return text("cityRepairApplied", "已核实修改");
        if (result.status === "stale") return text("cityRepairStale", "记录已变化，未写入");
        if (result.status === "unknown") return text("cityRepairUnknown", "保存结果未知，请重新扫描核实");
        return text("cityRepairFailed", "失败");
    }

    function savedLocationText(c: CityRepairCandidate): string {
        return [c.storedProvince, c.storedCity, c.storedDistrict].filter(Boolean).join(" · ") || "—";
    }

    function reparsedLocationText(c: CityRepairCandidate): string {
        if (c.reason === "unresolved") return text("cityRepairUnresolved", "未确定（无法从地址文本可靠识别）");
        return [c.reparsedProvince, c.reparsedCity, c.reparsedDistrict].filter(Boolean).join(" · ");
    }
</script>

<section class="lvct-city-repair" aria-busy={busy} aria-label={text("cityRepairTitle", "住址城市自查与修正")}>
    <div class="lvct-city-repair__head">
        <div class="lvct-city-repair__title">
            <span aria-hidden="true">📍</span>
            <b>{text("cityRepairTitle", "住址城市自查与修正")}</b>
        </div>
        <button type="button" class="b3-button b3-button--outline lvct-city-repair__btn" disabled={busy} onclick={() => void scan()}>
            {scanning ? text("cityRepairScanning", "只读扫描中…") : text("cityRepairScan", "只读扫描住址城市")}
        </button>
    </div>
    <p class="lvct-city-repair__hint">
        {text("cityRepairHint", "只读比较已保存的常住地城市与按新规则解析详细地址的结果；只列出不一致或无法确定的记录，不会自动修改。勾选确认后才写回，并在写前核对记录未被改动、写后回读校验。标准选择器/高德无地址文本的记录不在自查范围。")}
    </p>

    {#if errorText}
        <div class="lvct-city-repair__error" role="alert">{errorText}</div>
    {/if}

    {#if candidates === null}
        <p class="lvct-city-repair__empty">{text("cityRepairNotScanned", "尚未扫描。点击上方「只读扫描住址城市」查看是否存在误判记录。")}</p>
    {:else if candidates.length === 0}
        <p class="lvct-city-repair__empty" role="status">{text("cityRepairNone", "未发现需要修正的住址城市记录。")}</p>
    {:else}
        <div class="lvct-city-repair__summary" role="status">
            <span>{text("cityRepairFound", "发现 {n} 条需确认的住址记录", { n: candidates.length })}</span>
            {#if report.total > 0}
                <span>{text("cityRepairReport", "本次结果：已核实修改 {a} · 记录已变化 {s} · 失败 {f} · 未知 {u}", { a: report.applied, s: report.stale, f: report.failed, u: report.unknown })}</span>
            {/if}
        </div>
        <div class="lvct-city-repair__list">
            {#each candidates as candidate (candidate.docId)}
                {@const choice = choiceOf(candidate)}
                {@const result = results[candidate.docId]}
                <div class="lvct-city-repair__row" class:is-done={result?.status === "applied"}>
                    <div class="lvct-city-repair__row-head">
                        <b>{candidate.name}</b>
                        <span class="lvct-city-repair__raw" title={candidate.rawText}>{candidate.rawText}</span>
                    </div>
                    <div class="lvct-city-repair__compare">
                        <span>{text("cityRepairSaved", "已记录")}：{savedLocationText(candidate)}</span>
                        <span>{text("cityRepairNew", "新解析")}：{reparsedLocationText(candidate)}</span>
                    </div>
                    {#if !result || result.status !== "applied"}
                        <div class="lvct-city-repair__choices" role="group" aria-label={text("cityRepairChoiceLabel", "选择修正方式")}>
                            {#if candidate.adoptedResident}
                                <button type="button" class="b3-button b3-button--outline lvct-city-repair__choice" class:is-active={choice.action === "adopt"} aria-pressed={choice.action === "adopt"} disabled={busy} onclick={() => setAction(candidate, "adopt")}>
                                    {text("cityRepairAdopt", "采用新识别：{city}", { city: candidate.reparsedCity || "" })}
                                </button>
                            {/if}
                            <button type="button" class="b3-button b3-button--outline lvct-city-repair__choice" class:is-active={choice.action === "clear"} aria-pressed={choice.action === "clear"} disabled={busy} onclick={() => setAction(candidate, "clear")}>
                                {text("cityRepairClear", "清空城市，仅留地址文本")}
                            </button>
                            <button type="button" class="b3-button b3-button--outline lvct-city-repair__choice" class:is-active={choice.action === "repick"} aria-pressed={choice.action === "repick"} disabled={busy} onclick={() => setAction(candidate, "repick")}>
                                {text("cityRepairRepick", "用省市区选择器重选")}
                            </button>
                        </div>
                        {#if choice.action === "repick"}
                            <div class="lvct-city-repair__picker">
                                <RegionPicker kind="resident" label={text("cityRepairPickLabel", "重选常住地")} value={choice.repicked} people={[]} disabled={busy} {i18n} onChange={(next) => setRepicked(candidate, next)} />
                                {#if !choice.repicked}<p class="lvct-city-repair__hint">{text("cityRepairPickHint", "请选择标准省/市/区县；选择后点「应用所选修改」才会保存。重选会保留原详细地址文本，之后只读扫描仍可能把原文本列为未确定，以已保存的结构化城市为准。")}</p>{/if}
                            </div>
                        {/if}
                    {/if}
                    {#if result}
                        <div class="lvct-city-repair__result" class:is-error={result.status === "failed"} class:is-warn={result.status === "stale" || result.status === "unknown"} role="status">
                            <span>{statusLabel(result)}</span>{#if result.message}<span>：{result.message}</span>{/if}
                        </div>
                    {/if}
                </div>
            {/each}
        </div>
        <div class="lvct-city-repair__actions">
            <button type="button" class="b3-button b3-button--primary lvct-city-repair__btn" disabled={busy || pendingCandidates.length === 0} onclick={() => void applySelected()}>
                {applying ? text("cityRepairApplying", "正在保存并回读校验…") : text("cityRepairApply", "应用所选修改（{n} 条）", { n: pendingCandidates.length })}
            </button>
            <button type="button" class="b3-button b3-button--outline lvct-city-repair__btn" disabled={busy} onclick={() => void scan()}>
                {text("cityRepairRescan", "重新只读扫描")}
            </button>
        </div>
        <p class="lvct-city-repair__hint">
            {text("cityRepairAfterHint", "「清空城市」会保留原地址文本与定位坐标，仅清除省/市/区字段；若结果提示记录已变化或保存结果未知，请先重新只读扫描核实，不会自动重试写入。")}
        </p>
    {/if}
</section>

<style>
    .lvct-city-repair {
        display: flex;
        flex-direction: column;
        gap: 10px;
        min-width: 0;
        max-width: 100%;
        padding: 12px 0 4px;
        border-top: 1px solid var(--lvct-border-subtle, var(--b3-border-color, #e5e5e5));
        box-sizing: border-box;
    }
    .lvct-city-repair *,
    .lvct-city-repair *::before,
    .lvct-city-repair *::after { box-sizing: border-box; }
    .lvct-city-repair__head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }
    .lvct-city-repair__title {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 14px;
        color: var(--lvct-text-1, var(--b3-theme-on-background, #222));
    }
    .lvct-city-repair__hint {
        margin: 0;
        font-size: 12px;
        line-height: 1.55;
        color: var(--lvct-text-2, var(--b3-theme-on-surface-variant, #666));
    }
    .lvct-city-repair__btn {
        min-height: 44px;
        font-size: 13px;
    }
    .lvct-city-repair__error {
        padding: 8px 10px;
        border-radius: 8px;
        font-size: 13px;
        line-height: 1.5;
        color: var(--b3-theme-error, #b91c1c);
        background: rgba(185, 28, 28, 0.08);
    }
    .lvct-city-repair__empty {
        margin: 0;
        padding: 10px 12px;
        border: 1px dashed var(--lvct-border-subtle, #d8d8d8);
        border-radius: 10px;
        font-size: 13px;
        line-height: 1.5;
        color: var(--lvct-text-2, #666);
    }
    .lvct-city-repair__summary {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 12px;
        font-size: 12px;
        line-height: 1.5;
        color: var(--lvct-text-2, #666);
    }
    .lvct-city-repair__list {
        display: flex;
        flex-direction: column;
        gap: 10px;
        max-height: min(52vh, 560px);
        overflow-y: auto;
        padding: 2px;
    }
    .lvct-city-repair__row {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px;
        border: 1px solid var(--lvct-border-subtle, var(--b3-border-color, #e3e3e3));
        border-radius: 10px;
        background: var(--lvct-bg-surface, var(--b3-theme-surface, #fff));
        min-width: 0;
    }
    .lvct-city-repair__row.is-done { opacity: 0.86; }
    .lvct-city-repair__row-head {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 4px 10px;
        min-width: 0;
    }
    .lvct-city-repair__row-head b { font-size: 14px; }
    .lvct-city-repair__raw {
        font-size: 12px;
        color: var(--lvct-text-2, #666);
        overflow-wrap: anywhere;
        min-width: 0;
    }
    .lvct-city-repair__compare {
        display: flex;
        flex-direction: column;
        gap: 2px;
        font-size: 13px;
        line-height: 1.5;
        overflow-wrap: anywhere;
    }
    .lvct-city-repair__choices {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }
    .lvct-city-repair__choice {
        min-height: 44px;
        font-size: 13px;
        border-radius: 8px;
    }
    .lvct-city-repair__choice.is-active {
        border-color: var(--b3-theme-primary, #2563eb);
        color: var(--lvct-accent-text, #4756bc);
        box-shadow: inset 0 0 0 1px var(--b3-theme-primary, #2563eb);
    }
    .lvct-city-repair__picker {
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 0;
    }
    .lvct-city-repair__result {
        font-size: 13px;
        line-height: 1.5;
        color: var(--lvct-accent-text, #4756bc);
        overflow-wrap: anywhere;
    }
    .lvct-city-repair__result.is-warn { color: #b45309; }
    .lvct-city-repair__result.is-error { color: var(--b3-theme-error, #b91c1c); }
    .lvct-city-repair__actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
    }
    @media (max-width: 640px) {
        .lvct-city-repair__list { max-height: none; }
        .lvct-city-repair__actions .b3-button { flex: 1 1 150px; }
        .lvct-city-repair__head .b3-button { width: 100%; }
    }
</style>
