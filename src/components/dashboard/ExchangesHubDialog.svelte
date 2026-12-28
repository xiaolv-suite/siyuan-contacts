<script lang="ts">
    import { onMount, onDestroy } from "svelte";
    import type { ContactsPluginFacade } from "../../types";
    import type { ExchangesSummary, ExchangeRecordWithPerson } from "../../domain/exchanges-summary.ts";
    import { formatExchangeAmount } from "../../domain/exchanges-summary.ts";
    import type { ExchangeDirection, ExchangeKind } from "../../domain/exchanges";
    import type { ContactSummary } from "../../domain/person";
    import { newExchangeRequestId } from "../../services/exchanges";
    import { translateText } from "../../domain/translation";
    import { toLocalDateKey } from "../../domain/interactions.ts";
    import ViewState from "../ViewState.svelte";
    import { requestErrorMessage } from "../../shared/error-presenter";
    import { CheckCircle2, FileText, Plus } from "@lucide/svelte";

    let {
        facade,
        i18n,
        onClose,
        onOpenPerson,
    }: {
        facade: ContactsPluginFacade;
        i18n?: Readonly<Record<string, string>>;
        onClose: () => void;
        onOpenPerson?: (docId: string) => void;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let summary = $state<ExchangesSummary | null>(null);
    let loading = $state(true);
    /* 读取失败与操作失败分离：操作失败不清空已加载账本，读取失败才展示整页错误+重试 */
    let loadError = $state("");
    let actionError = $state("");
    let statusFilter = $state<"all" | "open" | "settled">("all");
    let kindFilter = $state<"all" | "item" | "money" | "favor">("all");
    let searchQuery = $state("");
    let creatingDoc = $state(false);
    let createdDocInfo = $state<{ docId: string; hpath: string; count: number } | null>(null);
    let busyRecordIds = $state<string[]>([]);
    let alive = true;
    let roster = $state<ContactSummary[]>([]);
    let rosterLoading = $state(false);
    let rosterError = $state("");
    let showAddForm = $state(false);
    let creating = $state(false);
    let addPersonId = $state("");
    let addKind = $state<ExchangeKind>("money");
    let addDirection = $state<ExchangeDirection>("receivable");
    let addDescription = $state("");
    let addAmount = $state<string | number>("");
    let addCurrency = $state("CNY");
    let addOccurredOn = $state(toLocalDateKey(new Date()));
    let addNote = $state("");
    let addSavingRequestId = $state("");
    let actionNotice = $state("");

    onDestroy(() => { alive = false; });

    async function loadData() {
        if (!facade.loadExchangesSummary) return;
        loading = true;
        loadError = "";
        try {
            const res = await facade.loadExchangesSummary();
            if (alive) summary = res;
        } catch (err) {
            if (alive) loadError = requestErrorMessage(err);
        } finally {
            if (alive) loading = false;
        }
    }

    async function loadRoster() {
        if (typeof facade.listContacts !== "function") return;
        rosterLoading = true;
        rosterError = "";
        try {
            const people = await facade.listContacts();
            if (alive) roster = [...people].sort((left, right) => left.name.localeCompare(right.name, "zh-Hans-CN") || left.docId.localeCompare(right.docId));
        } catch (err) {
            if (alive) rosterError = requestErrorMessage(err);
        } finally {
            if (alive) rosterLoading = false;
        }
    }

    onMount(() => {
        void loadData();
        void loadRoster();
    });

    const filteredRecords = $derived.by<ExchangeRecordWithPerson[]>(() => {
        if (!summary) return [];
        const q = searchQuery.trim().toLowerCase();
        return summary.records.filter((r) => {
            if (statusFilter !== "all" && r.status !== statusFilter) return false;
            if (kindFilter !== "all" && r.kind !== kindFilter) return false;
            if (q) {
                const haystack = [r.personName, r.description, r.note ?? "", r.occurredOn, r.currency ?? "", r.amount === undefined ? "" : String(r.amount)]
                    .join(" ").toLowerCase();
                if (!haystack.includes(q)) return false;
            }
            return true;
        });
    });

    async function toggleRecordStatus(record: ExchangeRecordWithPerson) {
        if (!facade.changePersonExchangeStatus || busyRecordIds.includes(record.id)) return;
        if (record.status !== "open" && record.status !== "settled") return;
        busyRecordIds = [...busyRecordIds, record.id];
        actionError = "";
        actionNotice = "";
        const nextStatus = record.status === "open" ? "settled" : "open";
        const today = toLocalDateKey(new Date());
        try {
            await facade.changePersonExchangeStatus(
                record.id,
                nextStatus,
                nextStatus === "settled" ? today : "",
                { updatedAt: record.updatedAt }
            );
            if (alive) await loadData();
        } catch (err) {
            if (alive) actionError = requestErrorMessage(err);
        } finally {
            busyRecordIds = busyRecordIds.filter((id) => id !== record.id);
        }
    }

    function resetAddDraft() {
        addPersonId = "";
        addKind = "money";
        addDirection = "receivable";
        addDescription = "";
        addAmount = "";
        addCurrency = "CNY";
        addOccurredOn = toLocalDateKey(new Date());
        addNote = "";
        addSavingRequestId = "";
    }

    async function toggleAddForm() {
        if (creating) return;
        if (showAddForm) {
            showAddForm = false;
            resetAddDraft();
            return;
        }
        actionError = "";
        actionNotice = "";
        showAddForm = true;
        if (roster.length === 0 && !rosterLoading) await loadRoster();
    }

    async function submitAddExchange() {
        if (creating || !facade.createPersonExchange) return;
        if (!addPersonId) {
            actionError = text("wc2_exchangesPickPerson", "请先选择联系人");
            return;
        }
        if (!addDescription.trim()) {
            actionError = text("wc2_exchangesDescRequired", "请填写往来内容");
            return;
        }
        const numericAmount = Number(String(addAmount ?? "").trim());
        if (addKind === "money" && (!Number.isFinite(numericAmount) || numericAmount <= 0)) {
            actionError = text("wc2_exchangesAmountRequired", "金钱往来请填写大于 0 的金额");
            return;
        }
        const requestId = addSavingRequestId || newExchangeRequestId();
        addSavingRequestId = requestId;
        creating = true;
        actionError = "";
        actionNotice = "";
        try {
            await facade.createPersonExchange({
                requestId,
                personDocId: addPersonId,
                kind: addKind,
                direction: addDirection,
                description: addDescription.trim(),
                ...(addKind === "money" ? { amount: numericAmount } : {}),
                currency: addKind === "money" ? (addCurrency.trim() || "CNY") : undefined,
                occurredOn: addOccurredOn,
                ...(addNote.trim() ? { note: addNote.trim() } : {}),
            });
            if (!alive) return;
            resetAddDraft();
            showAddForm = false;
            actionNotice = text("wc2_exchangesCreated", "往来已记录并刷新账本");
            await loadData();
        } catch (err) {
            if (alive) actionError = requestErrorMessage(err);
        } finally {
            if (alive) creating = false;
        }
    }

    async function handleCreateLedgerDoc() {
        if (!facade.createExchangesLedgerDoc || creatingDoc) return;
        creatingDoc = true;
        actionError = "";
        try {
            const res = await facade.createExchangesLedgerDoc();
            if (alive) {
                if (res) createdDocInfo = res;
                else actionError = text("ledgerDocFailed", "生成账簿文档失败，请检查笔记本设置");
            }
        } catch (err) {
            if (alive) actionError = requestErrorMessage(err);
        } finally {
            if (alive) creatingDoc = false;
        }
    }
</script>

<div class="lvct-exchanges-hub" role="region" aria-label="人情礼尚往来大账本">
    {#if loading}
        <ViewState compact loading title="正在读取全库人情往来记录…" />
    {:else if loadError}
        <ViewState compact error title="读取人情账本失败" description={loadError}>
            <button type="button" class="b3-button b3-button--outline" onclick={loadData}>{text("c3_1252_contacts_0202", "重试")}</button>
        </ViewState>
    {:else if summary}
        {#if actionError}
            <div class="lvct-form__error" role="alert" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span>{actionError}</span>
                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (actionError = "")}>{text("close", "关闭")}</button>
            </div>
        {/if}
        {#if actionNotice}
            <div class="lvct-exchanges-hub__notice fn__flex" role="status">
                <span>{actionNotice}</span>
                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (actionNotice = "")}>{text("close", "关闭")}</button>
            </div>
        {/if}
        <!-- 顶部指标大盘 -->
        <div class="lvct-exchanges-hub__stats-grid">
            <div class="lvct-exchanges-hub__stat-card">
                <span class="lvct-exchanges-hub__stat-num">{summary.totalRecords}</span>
                <span class="lvct-exchanges-hub__stat-label">{text("c3_1252_contacts_0237", "往来总笔数")}</span>
            </div>
            <div class="lvct-exchanges-hub__stat-card lvct-exchanges-hub__stat-card--warn">
                <span class="lvct-exchanges-hub__stat-num">{summary.openCount}</span>
                <span class="lvct-exchanges-hub__stat-label">{text("c3_1252_contacts_0238", "待处理/待答谢")}</span>
            </div>
            <div class="lvct-exchanges-hub__stat-card lvct-exchanges-hub__stat-card--success">
                <span class="lvct-exchanges-hub__stat-num">{summary.settledCount}</span>
                <span class="lvct-exchanges-hub__stat-label">{text("c3_1252_contacts_0239", "已结清/已答谢")}</span>
            </div>
            <div class="lvct-exchanges-hub__stat-card">
                <span class="lvct-exchanges-hub__stat-num">🎁 {summary.byKind.item}</span>
                <span class="lvct-exchanges-hub__stat-label">{text("c3_1252_contacts_0240", "礼品 · 款项")} {summary.byKind.money} {text("c3_1252_contacts_0241", "· 人情")} {summary.byKind.favor}</span>
            </div>
        </div>

        {#if createdDocInfo}
            <div class="lvct-exchanges-hub__notice fn__flex" role="status">
                <span>🧧 <b>{text("c3_1252_contacts_0242", "人情账簿文档")}</b> {text("c3_1252_contacts_0243", "已成功生成至")} <code>{createdDocInfo.hpath}</code></span>
                <button
                    type="button"
                    class="b3-button b3-button--small b3-button--text"
                    style="color: var(--lvct-accent-text);"
                    onclick={() => {
                        onClose?.();
                        facade.openPersonDoc?.(createdDocInfo!.docId);
                    }}
                >
                    {text("c3_1252_contacts_0244", "在主编辑器打开 ↗")}
                </button>
            </div>
        {/if}

        {#if summary.moneySummary.byCurrency?.length}
            <div class="fn__flex" style="gap: 8px; flex-wrap: wrap;" aria-label="按币种统计，不做汇率换算">
                {#each summary.moneySummary.byCurrency as total (total.currency)}
                    <span class="lvct-chip lvct-chip--tag">{total.currency} {text("c3_1252_contacts_0245", "· 收到")} {formatExchangeAmount(total.receivableTotal, total.currency, 2)} {text("c3_1252_contacts_0246", "· 送出")} {formatExchangeAmount(total.payableTotal, total.currency, 2)}</span>
                {/each}
            </div>
        {/if}

        <!-- 筛选与控制条 -->
        <div class="lvct-exchanges-hub__filter-bar fn__flex">
            <div class="fn__flex" style="gap: 6px; align-items: center; flex-wrap: wrap;">
                <span class="ft__smaller ft__on-surface">{text("c3_1252_contacts_0247", "状态：")}</span>
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    class:b3-chip--primary={statusFilter === "all"}
                    onclick={() => (statusFilter = "all")}
                >{text("c3_1252_contacts_0248", "全部 (")}{summary.totalRecords})</button>
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    class:b3-chip--primary={statusFilter === "open"}
                    onclick={() => (statusFilter = "open")}
                >{text("c3_1252_contacts_0249", "待处理 (")}{summary.openCount})</button>
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    class:b3-chip--primary={statusFilter === "settled"}
                    onclick={() => (statusFilter = "settled")}
                >{text("c3_1252_contacts_0250", "已结清 (")}{summary.settledCount})</button>
            </div>

            <div class="fn__flex" style="gap: 6px; align-items: center; flex-wrap: wrap;">
                <span class="ft__smaller ft__on-surface">{text("c3_1252_contacts_0251", "类别：")}</span>
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    class:b3-chip--primary={kindFilter === "all"}
                    onclick={() => (kindFilter = "all")}
                >{text("c3_1252_contacts_0252", "全部")}</button>
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    class:b3-chip--primary={kindFilter === "item"}
                    onclick={() => (kindFilter = "item")}
                >{text("c3_1252_contacts_0253", "🎁 礼品 (")}{summary.byKind.item})</button>
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    class:b3-chip--primary={kindFilter === "money"}
                    onclick={() => (kindFilter = "money")}
                >{text("c3_1252_contacts_0254", "💰 款项 (")}{summary.byKind.money})</button>
                <button
                    type="button"
                    class="b3-chip font-size-11"
                    class:b3-chip--primary={kindFilter === "favor"}
                    onclick={() => (kindFilter = "favor")}
                >{text("c3_1252_contacts_0255", "🤝 人情 (")}{summary.byKind.favor})</button>
            </div>
            <div class="fn__flex" style="gap: 6px; align-items: center; flex-wrap: wrap; flex: 1 1 220px;">
                <input
                    class="b3-text-field fn__flex-1"
                    style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px; min-width: 150px;"
                    type="search"
                    bind:value={searchQuery}
                    placeholder={text("wc2_exchangesSearch", "搜索联系人、往来内容、备注或日期")}
                    aria-label={text("wc2_exchangesSearchAria", "搜索人情往来记录")}
                />
                <button
                    type="button"
                    class="b3-button b3-button--primary b3-button--small"
                    style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;"
                    disabled={creating}
                    onclick={() => void toggleAddForm()}
                >
                    <Plus size={13} class="lvct-icon-inline" />
                    {showAddForm ? text("wc2_exchangesCollapseAdd", "收起新增") : text("wc2_exchangesAddBtn", "新增往来")}
                </button>
            </div>
        </div>

        {#if showAddForm}
            <div class="lvct-exchanges-hub__add-form" role="group" aria-label={text("wc2_exchangesAddAria", "新增人情往来记录")} style="display: flex; flex-direction: column; gap: 8px; margin: 10px 0; padding: 10px 12px; border: 1px solid var(--lvct-border-subtle); border-radius: var(--lvct-r-card, 12px);">
                <label><span class="ft__smaller ft__on-surface">{text("wc2_exchangesPerson", "联系人")}</span>
                    {#if rosterError}
                        <p class="lvct-form__error" role="alert">{rosterError}</p>
                        <button type="button" class="b3-button b3-button--outline b3-button--small" style="min-height: 44px;" onclick={() => void loadRoster()}>{text("commonRetry", "重试")}</button>
                    {:else if rosterLoading}
                        <p class="ft__smaller ft__on-surface" role="status">{text("wc2_exchangesRosterLoading", "正在读取联系人名册…")}</p>
                    {:else}
                        <select class="b3-select fn__block" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" bind:value={addPersonId} disabled={creating} aria-label={text("wc2_exchangesPerson", "联系人")}>
                            <option value="">{text("wc2_exchangesPickPersonPlaceholder", "请选择联系人…")}</option>
                            {#each roster as person (person.docId)}
                                <option value={person.docId}>{person.name}{person.group ? ` · ${person.group}` : ""}</option>
                            {/each}
                        </select>
                    {/if}
                </label>
                <div class="fn__flex" style="gap: 8px; flex-wrap: wrap;">
                    <label class="fn__flex-1" style="min-width: 120px;"><span class="ft__smaller ft__on-surface">{text("wc2_exchangesKind", "类别")}</span>
                        <select class="b3-select fn__block" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" bind:value={addKind} disabled={creating} aria-label={text("wc2_exchangesKind", "类别")}>
                            <option value="money">{text("wc2_exchangesKindMoney", "金钱")}</option>
                            <option value="item">{text("wc2_exchangesKindItem", "物品")}</option>
                            <option value="favor">{text("wc2_exchangesKindFavor", "人情")}</option>
                        </select>
                    </label>
                    <label class="fn__flex-1" style="min-width: 120px;"><span class="ft__smaller ft__on-surface">{text("wc2_exchangesDirection", "方向")}</span>
                        <select class="b3-select fn__block" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" bind:value={addDirection} disabled={creating} aria-label={text("wc2_exchangesDirection", "方向")}>
                            <option value="receivable">{text("wc2_exchangesDirectionReceivable", "收到 / 对方予我")}</option>
                            <option value="payable">{text("wc2_exchangesDirectionPayable", "送出 / 我予对方")}</option>
                        </select>
                    </label>
                </div>
                <label><span class="ft__smaller ft__on-surface">{text("wc2_exchangesDescription", "往来内容")}</span>
                    <input class="b3-text-field fn__block" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" type="text" bind:value={addDescription} disabled={creating} placeholder={text("wc2_exchangesDescriptionPlaceholder", "例如：结婚礼金 / 中秋月饼")} aria-label={text("wc2_exchangesDescription", "往来内容")} />
                </label>
                {#if addKind === "money"}
                    <div class="fn__flex" style="gap: 8px; flex-wrap: wrap;">
                        <label class="fn__flex-1" style="min-width: 120px;"><span class="ft__smaller ft__on-surface">{text("wc2_exchangesAmount", "金额")}</span>
                            <input class="b3-text-field fn__block" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" type="number" inputmode="decimal" min="0" step="0.01" bind:value={addAmount} disabled={creating} aria-label={text("wc2_exchangesAmount", "金额")} />
                        </label>
                        <label class="fn__flex-1" style="min-width: 100px;"><span class="ft__smaller ft__on-surface">{text("wc2_exchangesCurrency", "币种")}</span>
                            <input class="b3-text-field fn__block" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" type="text" bind:value={addCurrency} disabled={creating} aria-label={text("wc2_exchangesCurrency", "币种")} />
                        </label>
                    </div>
                {/if}
                <div class="fn__flex" style="gap: 8px; flex-wrap: wrap;">
                    <label class="fn__flex-1" style="min-width: 140px;"><span class="ft__smaller ft__on-surface">{text("wc2_exchangesOccurredOn", "发生日期")}</span>
                        <input class="b3-text-field fn__block" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" type="date" bind:value={addOccurredOn} disabled={creating} aria-label={text("wc2_exchangesOccurredOn", "发生日期")} />
                    </label>
                    <label class="fn__flex-1" style="min-width: 180px;"><span class="ft__smaller ft__on-surface">{text("wc2_exchangesNote", "备注（可选）")}</span>
                        <input class="b3-text-field fn__block" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" type="text" bind:value={addNote} disabled={creating} aria-label={text("wc2_exchangesNote", "备注（可选）")} />
                    </label>
                </div>
                <div class="fn__flex" style="gap: 8px; justify-content: flex-end;">
                    <button type="button" class="b3-button b3-button--cancel" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" disabled={creating} onclick={() => void toggleAddForm()}>{text("commonCancel", "取消")}</button>
                    <button type="button" class="b3-button b3-button--primary" style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;" disabled={creating} onclick={() => void submitAddExchange()}>
                        {creating ? text("commonSaving", "保存中…") : text("wc2_exchangesSave", "保存往来")}
                    </button>
                </div>
            </div>
        {/if}

        <!-- 往来记录明细清单 -->
        <div class="lvct-exchanges-hub__list">
            {#if filteredRecords.length === 0}
                <ViewState compact title="无匹配往来记录" description="当前筛选条件下没有往来记录。" />
            {:else}
                {#each filteredRecords as r (r.id)}
                    <div class="lvct-exchanges-hub__row fn__flex">
                        <div class="lvct-exchanges-hub__row-date">
                            <span>{r.occurredOn}</span>
                            <small class="ft__smaller ft__on-surface">{r.direction === "receivable" ? "🎁 收到" : "📤 送出"}</small>
                        </div>
                        <div class="lvct-exchanges-hub__row-main">
                            <div class="fn__flex" style="gap: 6px; align-items: center;">
                                <button
                                    type="button"
                                    class="b3-button b3-button--text lvct-exchanges-hub__person-link"
                                    onclick={() => onOpenPerson?.(r.personDocId)}
                                    title="查看联系人画像"
                                >
                                    {r.personName}
                                </button>
                                <b class="lvct-exchanges-hub__desc">{r.description}</b>
                                {#if r.amount}
                                    <span class="lvct-chip lvct-chip--tag">{formatExchangeAmount(r.amount, r.currency)}</span>
                                {/if}
                            </div>
                            {#if r.note}
                                <p class="lvct-exchanges-hub__note">{r.note}</p>
                            {/if}
                        </div>
                        <div class="lvct-exchanges-hub__row-actions">
                            {#if r.status === "cancelled"}
                                <span class="lvct-chip lvct-chip--tag">{text("c3_1252_contacts_0256", "已取消")}</span>
                            {:else}
                                <button
                                    type="button"
                                    class="b3-button b3-button--small"
                                    style="border-radius: var(--lv-r-pill, 9999px);"
                                    class:b3-button--outline={r.status === "open"}
                                    class:b3-button--text={r.status === "settled"}
                                    disabled={busyRecordIds.includes(r.id) || creating}
                                    onclick={() => void toggleRecordStatus(r)}
                                    title={r.status === "open" ? "标记为已结清/已答谢" : "重新设为待处理"}
                                >
                                    {#if r.status === "open"}
                                        {text("c3_1252_contacts_0257", "✓ 标为已结清")}
                                    {:else}
                                        <CheckCircle2 size={12} class="lvct-text-success lvct-icon-inline" /> {text("c3_1252_contacts_0258", "已结清")}
                                    {/if}
                                </button>
                            {/if}
                        </div>
                    </div>
                {/each}
            {/if}
        </div>

        <!-- 底部操作栏 -->
        <div class="lvct-exchanges-hub__footer fn__flex">
            {#if facade.createExchangesLedgerDoc}
                <button
                    type="button"
                    class="b3-button b3-button--outline"
                    onclick={handleCreateLedgerDoc}
                    disabled={creatingDoc || summary.totalRecords === 0}
                    title="在当前笔记本生成 Markdown 格式的完整人情大账簿笔记"
                >
                    <FileText size={13} class="lvct-icon-inline" /> {creatingDoc ? "账簿生成中…" : "沉淀为思源账簿文档 ↗"}
                </button>
            {/if}
            <button type="button" class="b3-button b3-button--cancel" onclick={onClose}>{text("c3_1252_contacts_0032", "关闭")}</button>
        </div>
    {/if}
</div>
