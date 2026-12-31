<script lang="ts">
    import {
        LUNAR_DAY_NAMES,
        LUNAR_MONTH_NAMES,
        lunarLeapMonth,
        lunarToSolar,
    } from "../../domain/lunar";
    import { BirthDateCodec } from "../../domain/birth-date-codec.ts";
    import { translateText } from "../../domain/translation";
    import { getContactsI18nMessages } from "../../shared/i18n-runtime";

    let {
        value = "",
        isLunar = false,
        lunarLeap = false,
        disabled = false,
        label = "生日",
        onValueChange,
        onModeChange,
        onLeapChange,
        invalid = false,
        describedBy = undefined,
    }: {
        value?: string;
        isLunar?: boolean;
        lunarLeap?: boolean;
        disabled?: boolean;
        label?: string;
        onValueChange: (value: string) => void;
        onModeChange: (isLunar: boolean) => void;
        onLeapChange?: (lunarLeap: boolean) => void;
        invalid?: boolean;
        describedBy?: string;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(getContactsI18nMessages(), key, fallback, values));

    const MIN_YEAR = 1900;
    const MAX_YEAR = 2100;
    const years = Array.from({ length: MAX_YEAR - MIN_YEAR + 1 }, (_, index) => MIN_YEAR + index);
    let lunarYear = $state(0);
    let lunarMonth = $state(0);
    let lunarDay = $state(0);
    let lunarUnknownYear = $state(false);
    let modeError = $state("");
    let lastSynced = "";

    function parseDateKey(input: string): [number, number, number] | undefined {
        const match = input.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!match) return undefined;
        return [Number(match[1]), Number(match[2]), Number(match[3])];
    }

    function formatDateKey(year: number, month: number, day: number): string {
        return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }

    function syncLunarParts(): void {
        if (!isLunar || value === lastSynced) return;
        lastSynced = value;
        const parts = parseDateKey(value);
        if (!parts) {
            lunarYear = 0;
            lunarMonth = 0;
            lunarDay = 0;
            lunarUnknownYear = false;
            return;
        }
        lunarYear = parts[0];
        lunarUnknownYear = parts[0] === 0;
        lunarMonth = parts[1];
        lunarDay = parts[2];
    }

    $effect(() => {
        isLunar;
        value;
        syncLunarParts();
    });

    const calcLunarYear = $derived(lunarYear > 0 ? lunarYear : BirthDateCodec.UNKNOWN_YEAR_BASE);
    const canBeLeapMonth = $derived(
        Boolean(lunarMonth && (lunarYear > 0 ? lunarLeapMonth(lunarYear) === lunarMonth : false)),
    );
    const effectiveLeap = $derived(Boolean(lunarLeap && canBeLeapMonth));

    const validLunarDays = $derived.by(() => {
        if ((!lunarYear && !lunarUnknownYear) || !lunarMonth) return [] as number[];
        return Array.from({ length: 30 }, (_, index) => index + 1)
            .filter((day) => {
                const candidate = formatDateKey(lunarYear, lunarMonth, day);
                return Boolean(lunarToSolar(calcLunarYear, lunarMonth, day, effectiveLeap))
                    && BirthDateCodec.toAvTimestampMs({ birthday: candidate, isLunar: true, lunarLeap: effectiveLeap }) !== null;
            });
    });

    function switchMode(nextIsLunar: boolean): void {
        if (nextIsLunar === isLunar) return;
        modeError = "";
        let nextValue = value;
        let nextLeap = false;
        const parts = parseDateKey(value);
        if (parts) {
            if (nextIsLunar) {
                const converted = BirthDateCodec.convertSolarToLunar(value);
                if (!converted) {
                    modeError = "该日期超出农历换算范围（1900-2100），暂不能切换为农历。";
                    return;
                }
                if (BirthDateCodec.toAvTimestampMs(converted) === null) {
                    modeError = "该日期对应的农历月日暂不能编码，请改选相邻日期。";
                    return;
                }
                nextValue = converted.birthday;
                nextLeap = Boolean(converted.lunarLeap);
                const convertedParts = parseDateKey(nextValue);
                if (convertedParts) {
                    lunarYear = convertedParts[0];
                    lunarUnknownYear = convertedParts[0] === 0;
                    lunarMonth = convertedParts[1];
                    lunarDay = convertedParts[2];
                }
            } else {
                const solarKey = BirthDateCodec.convertLunarToSolar({
                    birthday: value,
                    isLunar: true,
                    lunarLeap: Boolean(lunarLeap),
                }, parts[0] === 0);
                if (!solarKey) {
                    modeError = "该农历日期超出换算范围（1900-2100），请先调整农历年份。";
                    return;
                }
                nextValue = solarKey;
            }
        }
        lastSynced = nextIsLunar ? nextValue : "";
        onModeChange(nextIsLunar);
        onLeapChange?.(nextIsLunar ? nextLeap : false);
        if (nextValue !== value) onValueChange(nextValue);
    }

    function updateLunarPart(part: "year" | "month" | "day", raw: string): void {
        const parsed = Number(raw);
        if (part === "year") {
            if (raw === "0") {
                lunarYear = 0;
                lunarUnknownYear = true;
            } else {
                lunarYear = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
                lunarUnknownYear = false;
            }
        }
        if (part === "month") lunarMonth = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
        if (part === "day") lunarDay = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
        const nextCalcYear = lunarYear > 0 ? lunarYear : 2000;
        const nextCanLeap = Boolean(lunarYear > 0 && lunarMonth && lunarLeapMonth(lunarYear) === lunarMonth);
        const nextLeap = Boolean(lunarLeap && nextCanLeap);
        if (lunarLeap && !nextCanLeap) {
            onLeapChange?.(false);
        }
        const allowedDays = Array.from({ length: 30 }, (_, index) => index + 1)
            .filter((d) => Boolean(lunarToSolar(nextCalcYear, lunarMonth, d, nextLeap)));
        if (lunarDay && lunarMonth && (lunarYear > 0 || lunarUnknownYear) && !allowedDays.includes(lunarDay)) {
            lunarDay = allowedDays[allowedDays.length - 1] ?? 0;
        }
        const hasYearSelected = lunarYear > 0 || lunarUnknownYear;
        const nextValue = hasYearSelected && lunarMonth && lunarDay && lunarToSolar(nextCalcYear, lunarMonth, lunarDay, nextLeap)
            ? formatDateKey(lunarYear, lunarMonth, lunarDay)
            : "";
        lastSynced = nextValue;
        onValueChange(nextValue);
    }

    function toggleLeapMonth(checked: boolean): void {
        const nextLeap = Boolean(checked && canBeLeapMonth);
        onLeapChange?.(nextLeap);
        if (!lunarYear || !lunarMonth || !lunarDay) return;
        const allowedDays = Array.from({ length: 30 }, (_, index) => index + 1)
            .filter((d) => Boolean(lunarToSolar(lunarYear, lunarMonth, d, nextLeap)));
        if (!allowedDays.includes(lunarDay)) {
            lunarDay = allowedDays[allowedDays.length - 1] ?? 0;
        }
        const nextValue = lunarDay && lunarToSolar(lunarYear, lunarMonth, lunarDay, nextLeap)
            ? formatDateKey(lunarYear, lunarMonth, lunarDay)
            : "";
        lastSynced = nextValue;
        if (nextValue !== value) onValueChange(nextValue);
    }
</script>

<div class="lvct-birthday-field" aria-invalid={invalid} aria-describedby={describedBy}>
    <div class="lvct-birthday-field__mode" role="group" aria-label="生日历法">
        <button type="button" class:lvct-birthday-field__mode-active={!isLunar} class="b3-button b3-button--text" aria-pressed={!isLunar} onclick={() => switchMode(false)} {disabled}>{text("qfCalendarSolar", "公历")}</button>
        <button type="button" class:lvct-birthday-field__mode-active={isLunar} class="b3-button b3-button--text" aria-pressed={isLunar} onclick={() => switchMode(true)} {disabled}>{text("formLunar", "农历")}</button>
    </div>
    {#if modeError}<small class="ft__error" role="alert">{modeError}</small>{/if}
    {#if isLunar}
        <div class="lvct-birthday-field__lunar" aria-label={`${label}（农历）`}>
            <select class="b3-select" aria-label="农历年份" aria-invalid={invalid} aria-describedby={describedBy} value={lunarUnknownYear ? "0" : (lunarYear || "")} onchange={(event) => updateLunarPart("year", (event.currentTarget as HTMLSelectElement).value)} {disabled}>
                <option value="">{text("c3_1252_contacts_0008", "年")}</option>
                <option value="0">{text("c3_1254_contacts_c2_083", "未知年份")}</option>
                {#each years as year (year)}<option value={year}>{year}{text("c3_1252_contacts_0008", "年")}</option>{/each}
            </select>
            <select class="b3-select" aria-label="农历月份" aria-invalid={invalid} aria-describedby={describedBy} value={lunarMonth || ""} onchange={(event) => updateLunarPart("month", (event.currentTarget as HTMLSelectElement).value)} {disabled}>
                <option value="">{text("c3_1252_contacts_0009", "月")}</option>
                {#each LUNAR_MONTH_NAMES as name, index (name)}<option value={index + 1}>{name}{text("c3_1252_contacts_0009", "月")}</option>{/each}
            </select>
            <select class="b3-select" aria-label="农历日期" aria-invalid={invalid} aria-describedby={describedBy} value={lunarDay || ""} onchange={(event) => updateLunarPart("day", (event.currentTarget as HTMLSelectElement).value)} {disabled}>
                <option value="">{text("c3_1254_contacts_c2_084", "日")}</option>
                {#each validLunarDays as day (day)}<option value={day}>{LUNAR_DAY_NAMES[day - 1]}</option>{/each}
            </select>
            {#if canBeLeapMonth || lunarLeap}
                <label class="lvct-birthday-field__leap" style="display: inline-flex; align-items: center; gap: 4px; font-size: 12px; white-space: nowrap;">
                    <input
                        type="checkbox"
                        checked={effectiveLeap}
                        disabled={disabled || !canBeLeapMonth}
                        aria-label="闰月"
                        onchange={(event) => toggleLeapMonth((event.currentTarget as HTMLInputElement).checked)}
                    />
                    <span>{text("c3_1254_contacts_c2_085", "闰")}{lunarMonth ? LUNAR_MONTH_NAMES[lunarMonth - 1] : ""}{text("c3_1252_contacts_0009", "月")}</span>
                </label>
            {/if}
        </div>
        <small class="lvct-form__hint">{text("c3_1254_contacts_c2_086", "直接选择农历年、月、日；保存时会按农历计算生日提醒。")}</small>
    {:else}
        <input class="b3-text-field fn__block" type="date" aria-label={`${label}（公历）`} aria-invalid={invalid} aria-describedby={describedBy} value={value} oninput={(event) => onValueChange((event.currentTarget as HTMLInputElement).value)} {disabled} />
        <small class="lvct-form__hint">{text("c3_1254_contacts_c2_087", "按公历选择生日。")}</small>
    {/if}
</div>
