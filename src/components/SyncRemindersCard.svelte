<script lang="ts">
    /**
     * D6「同步与提醒」一屏卡：
     * 收拢生日/纪念日 → 小驴打卡、小驴管家日程、.ics 日历导出三个入口，
     * 展示连接状态、上次同步/导出结果，并把开关/立即同步/入口深链集中在一屏。
     * 只通过 facade 调用门面能力，不直接访问内核 API；状态仅存设备本地且不含联系人明文。
     */
    import { onDestroy, onMount } from "svelte";
    import type { ContactsPluginFacade } from "../types";
    import type { ContactSummary } from "../domain/person";
    import type { ViewPreferences } from "../domain/preferences";
    import { translateText } from "../domain/translation";
    import { resolvePortalRoot } from "../libs/core/lv-window-bus";
    import { formatSyncReminderTime, type CheckinSyncLog, type HomeSyncLog, type IcsExportLog } from "../domain/sync-reminders";
    import { detectCheckinBridgeCapabilities, type CheckinBridgeCapabilities } from "../bridge/checkin";
    import { detectHomeSyncBridge, openHomeReminders, type HomeBridgeStatus } from "../bridge/home";
    import {
        dismissSyncOptInNotice,
        isSyncOptInNoticeDismissed,
        loadSyncReminderLog,
        recordIcsExport,
    } from "../data/sync-reminder-log";
    import { requestErrorMessage } from "../shared/error-presenter";

    let {
        facade,
        i18n,
        onPreferencesUpdated,
        onClose,
    }: {
        facade: ContactsPluginFacade;
        i18n?: Readonly<Record<string, string>>;
        onPreferencesUpdated?: (preferences: ViewPreferences) => void;
        onClose?: () => void;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let alive = true;
    // svelte-ignore state_referenced_locally
    let prefs = $state<ViewPreferences>({ ...facade.viewPreferences });
    let roster = $state<readonly ContactSummary[]>([]);
    let upcomingCount = $state<number | null>(null);
    let log = $state(loadSyncReminderLog());
    let checkinInfo = $state<CheckinBridgeCapabilities>(detectCheckinBridgeCapabilities());
    let homeInfo = $state<HomeBridgeStatus>(detectHomeSyncBridge());
    let noticeDismissed = $state(isSyncOptInNoticeDismissed());
    let savingPrefs = $state(false);
    let busyCheckin = $state(false);
    let busyHome = $state(false);
    let exportingIcs = $state(false);
    let message = $state("");
    let messageError = $state(false);
    let bridgeRetryTimer: ReturnType<typeof setTimeout> | null = null;

    const checkinEnabled = $derived(prefs.syncOccasionsToCheckin === true);
    const showNotice = $derived(checkinEnabled && !noticeDismissed);
    const birthdayCount = $derived(roster.filter((person) => Boolean(person.birthday)).length);
    const checkinBadge = $derived.by(() => {
        if (checkinInfo.state === "ready") {
            return checkinInfo.version ? text("syncCheckinConnectedVersion", "已连接 · v{version}", { version: checkinInfo.version }) : text("syncCheckinConnected", "已连接");
        }
        if (checkinInfo.state === "pending") return text("syncCheckinPending", "版本不兼容（需 v5+）");
        if (checkinInfo.state === "failed") return text("syncCheckinFailed", "检测异常");
        return text("syncCheckinMissing", "未检测到");
    });
    const homeBadge = $derived.by(() => {
        if (homeInfo.state === "ready") return text("syncHomeConnected", "已连接");
        if (homeInfo.state === "pending") return text("syncHomePending", "版本不兼容");
        if (homeInfo.state === "failed") return text("syncHomeFailed", "检测异常");
        return text("syncHomeMissing", "未检测到");
    });
    const checkinLastText = $derived(describeCheckinLog(log.checkin));
    const homeLastText = $derived(describeHomeLog(log.home));
    const icsLastText = $derived(describeIcsLog(log.ics));

    function refreshBridges(): void {
        checkinInfo = detectCheckinBridgeCapabilities();
        homeInfo = detectHomeSyncBridge();
    }

    function describeSkipped(skipped: string): string {
        switch (skipped) {
            case "disabled": return text("syncSkippedDisabled", "未开启自动同步");
            case "uninitialized": return text("syncSkippedUninitialized", "工作区尚未初始化");
            case "read_failed": return text("syncSkippedReadFailed", "读取联系人或纪念日失败，本次未推送");
            case "unsupported_capability": return text("syncSkippedUnsupported", "对方版本不支持此同步");
            case "unsupported": return text("syncSkippedUnsupported", "对方版本不支持此同步");
            case "pending": return text("syncSkippedNotReady", "对方插件尚未就绪");
            case "not_ready": return text("syncSkippedNotReady", "对方插件尚未就绪");
            default: return skipped || text("syncSkippedUnknown", "未完成");
        }
    }

    function describeCheckinLog(entry: CheckinSyncLog | null): string {
        if (!entry) return text("syncNeverSynced", "尚未同步");
        const time = formatSyncReminderTime(entry.at);
        if (entry.skipped) return `${time} · ${describeSkipped(entry.skipped)}`;
        if (entry.failed > 0) {
            return text("syncCheckinLastPartial", "{time} · 部分失败：成功 {total} 条，失败 {failed} 项", {
                time,
                total: entry.birthdays + entry.anniversaries,
                failed: entry.failed,
            });
        }
        if (!entry.ok) return text("syncLastIncomplete", "{time} · 同步未完成", { time });
        return text("syncCheckinLastOk", "{time} · 生日 {birthdays} 条 · 纪念日 {anniversaries} 条", {
            time,
            birthdays: entry.birthdays,
            anniversaries: entry.anniversaries,
        });
    }

    function describeHomeLog(entry: HomeSyncLog | null): string {
        if (!entry) return text("syncNeverSynced", "尚未同步");
        const time = formatSyncReminderTime(entry.at);
        if (entry.skipped) return `${time} · ${describeSkipped(entry.skipped)}`;
        if (entry.failed > 0) {
            return text("syncHomeLastPartial", "{time} · 已写入 {synced} 条，失败 {failed} 条", {
                time,
                synced: entry.synced,
                failed: entry.failed,
            });
        }
        if (!entry.ok) return text("syncLastIncomplete", "{time} · 同步未完成", { time });
        return text("syncHomeLastOk", "{time} · 已写入 {synced} 条", { time, synced: entry.synced });
    }

    function describeIcsLog(entry: IcsExportLog | null): string {
        if (!entry) return text("syncIcsNever", "尚未导出");
        const time = formatSyncReminderTime(entry.at);
        return text("syncIcsLast", "{time} · {filename}", { time, filename: entry.filename || "日历文件" });
    }

    function setMessage(value: string, isError = false): void {
        message = value;
        messageError = isError;
    }

    async function loadContext(): Promise<void> {
        try {
            if (typeof facade.listContacts === "function") {
                const contacts = await facade.listContacts();
                if (alive) roster = Array.isArray(contacts) ? contacts : [];
            }
        } catch {
            if (alive) roster = [];
        }
        try {
            if (typeof facade.listUpcomingAnniversaries === "function") {
                const upcoming = await facade.listUpcomingAnniversaries(90);
                if (alive) upcomingCount = Array.isArray(upcoming) ? upcoming.length : 0;
            }
        } catch {
            if (alive) upcomingCount = null;
        }
    }

    onMount(() => {
        refreshBridges();
        void loadContext();
        // 插件按需加载时桥可能晚一步挂载：轻量复探一次，不轮询。
        bridgeRetryTimer = setTimeout(() => {
            if (!alive) return;
            refreshBridges();
        }, 900);
    });

    onDestroy(() => {
        alive = false;
        if (bridgeRetryTimer) clearTimeout(bridgeRetryTimer);
    });

    async function setCheckinEnabled(next: boolean): Promise<void> {
        if (savingPrefs || next === checkinEnabled) return;
        savingPrefs = true;
        setMessage("");
        try {
            const baseline = prefs;
            const saved = await facade.saveViewPreferences({ ...baseline, syncOccasionsToCheckin: next });
            if (!alive) return;
            prefs = saved && typeof saved === "object" ? saved : { ...baseline, syncOccasionsToCheckin: next };
            onPreferencesUpdated?.(prefs);
            if (next) {
                await runCheckinSync();
            } else {
                setMessage(text("syncCheckinTurnedOff", "已关闭自动同步；已推送到小驴打卡的事项不会自动删除，可在小驴打卡中自行管理。"));
            }
        } catch (error) {
            if (alive) setMessage(`${text("syncSavePrefsFailed", "保存开关失败")}：${requestErrorMessage(error)}`, true);
        } finally {
            if (alive) savingPrefs = false;
        }
    }

    async function runCheckinSync(): Promise<void> {
        if (busyCheckin) return;
        busyCheckin = true;
        setMessage("");
        refreshBridges();
        try {
            const res = await facade.syncOccasionsToCheckin?.();
            if (!alive) return;
            log = loadSyncReminderLog();
            if (!res) {
                setMessage(text("syncCheckinUnsupported", "当前版本不支持同步到小驴打卡"), true);
                return;
            }
            const skipped = res.skipped ?? "";
            if (skipped) {
                const isError = skipped !== "disabled" && skipped !== "uninitialized";
                const detail = describeSkipped(skipped);
                const prefix = skipped === "read_failed"
                    ? text("syncCheckinReadFailed", "读取联系人或纪念日失败，本次未推送（未冒充成功）")
                    : text("syncCheckinSkipped", "同步未执行：{reason}", { reason: detail });
                setMessage(prefix, isError);
                return;
            }
            const failed = res.failed ?? 0;
            if (failed > 0) {
                setMessage(text("syncCheckinFailedDetail", "同步未完全成功：生日 {birthdays} 条 · 纪念日 {anniversaries} 条，失败 {failed} 项", {
                    birthdays: res.birthdaysSynced,
                    anniversaries: res.anniversariesPushed,
                    failed,
                }), true);
                return;
            }
            if (!res.ok) {
                setMessage(text("syncCheckinNotOk", "同步未完成，请稍后重试"), true);
                return;
            }
            if (res.birthdaysSynced + res.anniversariesPushed === 0) {
                setMessage(text("syncCheckinNoPending", "已同步：暂无新增（没有待同步项，或事项已存在于小驴打卡）"));
            } else {
                setMessage(text("syncCheckinDone", "已同步：生日 {birthdays} 条 · 纪念日 {anniversaries} 条", {
                    birthdays: res.birthdaysSynced,
                    anniversaries: res.anniversariesPushed,
                }));
            }
        } catch (error) {
            if (alive) setMessage(`${text("syncFailed", "同步未完成")}：${requestErrorMessage(error)}`, true);
        } finally {
            if (alive) busyCheckin = false;
            refreshBridges();
        }
    }

    async function runHomeSync(): Promise<void> {
        if (busyHome) return;
        if (typeof facade.syncUpcomingAnniversariesToHome !== "function") {
            setMessage(text("syncHomeUnsupported", "当前版本不支持批量同步到小驴管家"), true);
            return;
        }
        busyHome = true;
        setMessage("");
        refreshBridges();
        try {
            const res = await facade.syncUpcomingAnniversariesToHome(90);
            if (!alive) return;
            log = loadSyncReminderLog();
            if (res?.skipped === "read_failed") {
                setMessage(text("syncHomeReadFailed", "读取纪念日失败，未写入小驴管家"), true);
                return;
            }
            const synced = Math.max(0, Number(res?.synced) || 0);
            const failed = Math.max(0, Number(res?.failed) || 0);
            if (failed > 0) {
                setMessage(synced > 0
                    ? text("syncHomePartialDone", "部分完成：已写入 {synced} 条，失败 {failed} 条", { synced, failed })
                    : text("syncHomeFailedDetail", "同步失败：{failed} 条未写入，请确认小驴管家已安装并就绪", { failed }), true);
            } else if (synced > 0) {
                setMessage(text("syncHomeDone", "已同步 {synced} 条近期纪念日到小驴管家", { synced }));
            } else {
                setMessage(text("syncHomeEmpty", "暂无近期纪念日可同步到小驴管家"));
            }
        } catch (error) {
            if (alive) setMessage(`${text("syncFailed", "同步未完成")}：${requestErrorMessage(error)}`, true);
        } finally {
            if (alive) busyHome = false;
            refreshBridges();
        }
    }

    async function runExportIcs(): Promise<void> {
        if (exportingIcs || typeof facade.exportAllAnniversariesIcs !== "function") return;
        exportingIcs = true;
        setMessage("");
        try {
            const res = await facade.exportAllAnniversariesIcs();
            const blob = new Blob([res.content], { type: "text/calendar;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const portalRoot = resolvePortalRoot();
            const ownerDoc = portalRoot.ownerDocument ?? document;
            const anchor = ownerDoc.createElement("a");
            anchor.href = url;
            anchor.download = res.filename;
            portalRoot.appendChild(anchor);
            anchor.click();
            portalRoot.removeChild(anchor);
            setTimeout(() => URL.revokeObjectURL(url), 0);
            recordIcsExport(res.filename);
            log = loadSyncReminderLog();
            setMessage(text("syncIcsDone", "已导出日历文件：{filename}", { filename: res.filename }));
        } catch (error) {
            if (alive) setMessage(`${text("syncIcsFailed", "导出失败")}：${requestErrorMessage(error)}`, true);
        } finally {
            if (alive) exportingIcs = false;
        }
    }

    function dismissNotice(): void {
        dismissSyncOptInNotice();
        noticeDismissed = true;
    }

    function handleOpenHomeReminders(): void {
        if (!openHomeReminders()) {
            setMessage(text("syncHomeOpenFailed", "未能打开小驴管家提醒页，请确认小驴管家已安装并就绪"), true);
        }
    }
</script>

<section class="lvct-sync-card" data-testid="sync-reminders-card" aria-label={text("syncRemindersAria", "同步与提醒")}>
    <header class="lvct-sync-card__header">
        <h3>{text("syncRemindersTitle", "同步与提醒")}</h3>
        <p>{text("syncRemindersIntro", "生日与纪念日只保存在人脉；只有你显式开启后，才会推送到小驴打卡或小驴管家。")}</p>
    </header>

    {#if showNotice}
        <div class="lvct-sync-card__notice" role="status" data-testid="sync-optin-notice">
            <p>{text("syncOptInNotice", "新版起，新安装默认不会自动推送生日/纪念日到小驴打卡；你此前开启的同步保持不变，可在下方随时调整。")}</p>
            <button type="button" class="b3-button b3-button--outline b3-button--small" onclick={dismissNotice}>{text("syncNoticeDismiss", "知道了")}</button>
        </div>
    {/if}

    <div class="lvct-sync-card__rows">
        <div class="lvct-sync-card__row" data-testid="sync-checkin-row">
            <div class="lvct-sync-card__main">
                <div class="lvct-sync-card__title">
                    <b>{text("syncCheckinTitle", "小驴打卡")}</b>
                    <span class="lvct-sync-badge" class:is-ready={checkinInfo.state === "ready"}>{checkinBadge}</span>
                </div>
                <p class="lvct-sync-card__meta">
                    {text("syncCheckinScope", "生日 {birthdays} 人 · 近期 90 天纪念日 {upcoming} 条", {
                        birthdays: birthdayCount,
                        upcoming: upcomingCount === null ? "—" : upcomingCount,
                    })}
                </p>
                <p class="lvct-sync-card__result" data-testid="sync-checkin-last">{text("syncLastLabel", "上次结果")}：{checkinLastText}</p>
            </div>
            <div class="lvct-sync-card__controls">
                <button
                    type="button"
                    role="switch"
                    class="lvct-sync-switch"
                    class:is-on={checkinEnabled}
                    aria-checked={checkinEnabled}
                    aria-label={text("syncCheckinSwitchAria", "自动同步生日与纪念日到小驴打卡")}
                    disabled={savingPrefs}
                    onclick={() => void setCheckinEnabled(!checkinEnabled)}
                >
                    <span class="lvct-sync-switch__track"><span class="lvct-sync-switch__thumb"></span></span>
                    <span class="lvct-sync-switch__label">{checkinEnabled ? text("syncSwitchOn", "已开启") : text("syncSwitchOff", "已关闭")}</span>
                </button>
                <button
                    type="button"
                    class="b3-button b3-button--outline"
                    disabled={busyCheckin || savingPrefs || !checkinEnabled}
                    title={!checkinEnabled ? text("syncCheckinDisabledTip", "请先开启自动同步开关") : undefined}
                    onclick={() => void runCheckinSync()}
                >{busyCheckin ? text("syncSyncing", "同步中…") : text("syncCheckinNow", "立即同步")}</button>
            </div>
        </div>

        <div class="lvct-sync-card__row" data-testid="sync-home-row">
            <div class="lvct-sync-card__main">
                <div class="lvct-sync-card__title">
                    <b>{text("syncHomeTitle", "小驴管家")}</b>
                    <span class="lvct-sync-badge" class:is-ready={homeInfo.state === "ready"}>{homeBadge}</span>
                </div>
                <p class="lvct-sync-card__meta">{text("syncHomeScope", "把近期纪念日按真实下次日期写入小驴管家日程提醒（手动触发）")}</p>
                <p class="lvct-sync-card__result" data-testid="sync-home-last">{text("syncLastLabel", "上次结果")}：{homeLastText}</p>
            </div>
            <div class="lvct-sync-card__controls">
                {#if homeInfo.canOpenReminders}
                    <button type="button" class="b3-button b3-button--text" onclick={handleOpenHomeReminders}>{text("syncHomeOpen", "打开管家提醒")}</button>
                {/if}
                <button
                    type="button"
                    class="b3-button b3-button--outline"
                    disabled={busyHome || typeof facade.syncUpcomingAnniversariesToHome !== "function"}
                    onclick={() => void runHomeSync()}
                >{busyHome ? text("syncSyncing", "同步中…") : text("syncHomeNow", "批量同步管家")}</button>
            </div>
        </div>

        <div class="lvct-sync-card__row" data-testid="sync-ics-row">
            <div class="lvct-sync-card__main">
                <div class="lvct-sync-card__title">
                    <b>{text("syncIcsTitle", "日历（.ics）")}</b>
                    <span class="lvct-sync-badge is-ready">{text("syncIcsLocal", "本地导出")}</span>
                </div>
                <p class="lvct-sync-card__meta">{text("syncIcsScope", "导出全部联系人的生日与纪念日（公历/农历），可导入手机或电脑日历")}</p>
                <p class="lvct-sync-card__result" data-testid="sync-ics-last">{text("syncIcsLastLabel", "上次导出")}：{icsLastText}</p>
            </div>
            <div class="lvct-sync-card__controls">
                <button
                    type="button"
                    class="b3-button b3-button--outline"
                    disabled={exportingIcs || typeof facade.exportAllAnniversariesIcs !== "function"}
                    onclick={() => void runExportIcs()}
                >{exportingIcs ? text("syncExporting", "导出中…") : text("syncIcsExport", "导出 .ics")}</button>
            </div>
        </div>
    </div>

    {#if message}
        <p class="lvct-sync-card__message" class:is-error={messageError} role="status" data-testid="sync-reminders-message">{message}</p>
    {/if}

    {#if onClose}
        <div class="lvct-sync-card__actions">
            <button type="button" class="b3-button b3-button--cancel" onclick={onClose}>{text("close", "关闭")}</button>
        </div>
    {/if}
</section>

<style>
    .lvct-sync-card {
        display: flex;
        flex-direction: column;
        gap: 10px;
        min-width: 0;
        padding: 12px 14px;
        border: 1px solid var(--lvct-border-subtle, rgba(44, 28, 16, 0.08));
        border-radius: var(--lvct-r-card, 16px);
        background: var(--lvct-bg-surface, #fff);
        box-shadow: var(--lvct-shadow-1, 0 2px 10px rgba(28, 24, 21, 0.04));
    }

    .lvct-sync-card__header h3 {
        margin: 0 0 4px;
        font-size: 15px;
        font-weight: 700;
        color: var(--lvct-text-1, var(--b3-theme-on-background));
    }

    .lvct-sync-card__header p {
        margin: 0;
        font-size: 12px;
        line-height: 1.55;
        color: var(--lvct-text-3, var(--b3-theme-on-surface-variant));
    }

    .lvct-sync-card__notice {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 10px;
        border: 1px solid color-mix(in srgb, var(--lv-data-amber, #d97706) 35%, transparent);
        border-radius: var(--lvct-r-md, 12px);
        background: color-mix(in srgb, var(--lv-data-amber, #d97706) 8%, transparent);
    }

    .lvct-sync-card__notice p {
        margin: 0;
        flex: 1 1 220px;
        font-size: 12px;
        line-height: 1.55;
        color: var(--lvct-text-2, var(--b3-theme-on-surface));
    }

    .lvct-sync-card__rows {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    .lvct-sync-card__row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 10px 12px;
        border: 1px solid var(--lvct-border-subtle, rgba(44, 28, 16, 0.08));
        border-radius: var(--lvct-r-md, 12px);
        background: var(--lvct-bg-app, var(--lvct-bg-surface, #fff));
    }

    .lvct-sync-card__main {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;
        flex: 1 1 auto;
    }

    .lvct-sync-card__title {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        font-size: 13px;
        color: var(--lvct-text-1, var(--b3-theme-on-background));
    }

    .lvct-sync-badge {
        display: inline-flex;
        align-items: center;
        padding: 1px 8px;
        border-radius: var(--lv-r-pill, 9999px);
        border: 1px solid var(--lvct-border-subtle, rgba(44, 28, 16, 0.12));
        font-size: 12px;
        line-height: 1.5;
        color: var(--lvct-text-3, var(--b3-theme-on-surface-variant));
        background: var(--lvct-bg-surface, #fff);
    }

    .lvct-sync-badge.is-ready {
        color: var(--lvct-success, #16a34a);
        border-color: color-mix(in srgb, var(--lvct-success, #16a34a) 35%, transparent);
        background: color-mix(in srgb, var(--lvct-success, #16a34a) 8%, transparent);
    }

    .lvct-sync-card__meta,
    .lvct-sync-card__result {
        margin: 0;
        font-size: 12px;
        line-height: 1.5;
        color: var(--lvct-text-3, var(--b3-theme-on-surface-variant));
        overflow-wrap: anywhere;
    }

    .lvct-sync-card__controls {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: flex-end;
        gap: 6px;
        flex-shrink: 0;
    }

    .lvct-sync-card__controls :global(.b3-button) {
        min-height: 36px;
        border-radius: var(--lv-r-pill, 9999px);
        white-space: nowrap;
    }

    .lvct-sync-switch {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-height: 44px;
        padding: 0 4px;
        border: none;
        background: transparent;
        color: var(--lvct-text-2, var(--b3-theme-on-surface));
        font-size: 12px;
        cursor: pointer;
        touch-action: manipulation;
    }

    .lvct-sync-switch:disabled {
        opacity: 0.6;
        cursor: default;
    }

    .lvct-sync-switch__track {
        position: relative;
        width: 36px;
        height: 20px;
        border-radius: 999px;
        background: var(--lvct-color-border-strong, rgba(120, 113, 108, 0.45));
        transition: background 0.16s ease;
    }

    .lvct-sync-switch__thumb {
        position: absolute;
        top: 2px;
        left: 2px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #fff;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
        transition: transform 0.16s ease;
    }

    .lvct-sync-switch.is-on .lvct-sync-switch__track {
        background: var(--lv-brand, #ea580c);
    }

    .lvct-sync-switch.is-on .lvct-sync-switch__thumb {
        transform: translateX(16px);
    }

    .lvct-sync-card__message {
        margin: 0;
        padding: 7px 10px;
        border-radius: var(--lvct-r-md, 12px);
        background: color-mix(in srgb, var(--lvct-success, #16a34a) 8%, transparent);
        color: var(--lvct-text-2, var(--b3-theme-on-surface));
        font-size: 12px;
        line-height: 1.5;
    }

    .lvct-sync-card__message.is-error {
        background: color-mix(in srgb, var(--lv-data-red, #dc2626) 10%, transparent);
        color: var(--lv-data-red, #dc2626);
    }

    .lvct-sync-card__actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
    }

    .lvct-sync-card__actions :global(.b3-button) {
        min-height: 36px;
        border-radius: var(--lv-r-pill, 9999px);
    }

    @media (max-width: 560px) {
        .lvct-sync-card__row {
            flex-direction: column;
            align-items: stretch;
            gap: 8px;
        }

        .lvct-sync-card__controls {
            justify-content: flex-start;
        }

        .lvct-sync-card__controls :global(.b3-button) {
            min-height: 44px;
            flex: 1 1 auto;
        }

        .lvct-sync-card__actions :global(.b3-button) {
            min-height: 44px;
        }
    }
</style>
