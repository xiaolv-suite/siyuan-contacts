<script lang="ts">
    /**
     * T-P1-08 / T-P207-02 自媒体博主信任清单（独立信息源视口）。
     * 硬隔离现实人脉：数据独立存于 creator-trust.json，一人一思源文档纯 Markdown。
     * 零新增样式块字节：复用全局 b3 样式 + CSS 变量内联，颜色不使用硬编码色值。
     */
    import { onMount } from "svelte";
    import type { Plugin } from "siyuan";
    import type { ContactsPluginContext } from "../core/context";
    import { translateText } from "../domain/translation";
    import { confirmDialog } from "../libs/confirm-dialog";
    import { toLocalDateKey } from "../domain/date-key.ts";
    import {
        loadCreatorTrustSnapshot,
        saveCreatorTrustRecord,
        deleteCreatorTrustRecord,
        type CreatorTrustSnapshot,
    } from "../services/creator-trust";
    import {
        CREATOR_PLATFORMS,
        CREATOR_TRUST_LEVELS,
        creatorTrustLevelMeta,
        type CreatorTrustLevel,
        type CreatorTrustRecord,
        type CreatorVerificationEvent,
    } from "../domain/creator-trust.ts";

    let {
        facade,
        isMobile = false,
    }: {
        facade: ContactsPluginContext;
        isMobile?: boolean;
    } = $props();

    const messages = $derived(facade.i18n);
    const plugin = $derived(facade as unknown as Plugin);
    const text = (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(messages, key, fallback, values);

    const DOMAIN_OPTIONS: readonly { value: string; key: string; fallback: string }[] = [
        { value: "AI", key: "creatorDomainAI", fallback: "AI" },
        { value: "科技", key: "creatorDomainTech", fallback: "科技" },
        { value: "财经", key: "creatorDomainFinance", fallback: "财经" },
        { value: "职场", key: "creatorDomainCareer", fallback: "职场" },
        { value: "健康", key: "creatorDomainHealth", fallback: "健康" },
        { value: "生活", key: "creatorDomainLife", fallback: "生活" },
        { value: "教育", key: "creatorDomainEducation", fallback: "教育" },
        { value: "文化", key: "creatorDomainCulture", fallback: "文化" },
        { value: "投资", key: "creatorDomainInvest", fallback: "投资" },
        { value: "其他", key: "creatorDomainOther", fallback: "其他" },
    ];

    const PLATFORM_LABELS: Record<string, { key: string; fallback: string }> = {
        wechat: { key: "creatorPlatformWechat", fallback: "微信公众号" },
        bilibili: { key: "creatorPlatformBilibili", fallback: "B站" },
        xiaohongshu: { key: "creatorPlatformXiaohongshu", fallback: "小红书" },
        douyin: { key: "creatorPlatformDouyin", fallback: "抖音" },
        zhihu: { key: "creatorPlatformZhihu", fallback: "知乎" },
        x: { key: "creatorPlatformX", fallback: "X / Twitter" },
        youtube: { key: "creatorPlatformYoutube", fallback: "YouTube" },
        blog: { key: "creatorPlatformBlog", fallback: "博客" },
        podcast: { key: "creatorPlatformPodcast", fallback: "播客" },
        other: { key: "creatorPlatformOther", fallback: "其他平台" },
    };

    function domainLabel(value: string): string {
        const found = DOMAIN_OPTIONS.find((option) => option.value === value);
        return found ? text(found.key, found.fallback) : value;
    }

    function platformLabel(platform: string): string {
        const found = PLATFORM_LABELS[platform] ?? PLATFORM_LABELS.other;
        return text(found.key, found.fallback);
    }

    function levelLabel(level: CreatorTrustLevel): string {
        switch (level) {
            case "core": return text("creatorLevelCore", "核心信任");
            case "recommended": return text("creatorLevelRecommended", "值得参考");
            case "watch": return text("creatorLevelWatch", "持续观察");
            default: return text("creatorLevelAvoid", "避雷拉黑");
        }
    }

    function levelColor(level: CreatorTrustLevel): string {
        if (level === "core") return "var(--b3-font-color5, var(--b3-theme-primary))";
        if (level === "recommended") return "var(--b3-theme-primary)";
        if (level === "watch") return "var(--b3-font-color3, var(--b3-theme-primary))";
        return "var(--b3-theme-error)";
    }

    function levelEmoji(level: CreatorTrustLevel): string {
        return creatorTrustLevelMeta(level).emoji;
    }

    let snapshot = $state<CreatorTrustSnapshot>({ records: [], dueIds: [], dueCount: 0 });
    let loading = $state(true);
    let error = $state("");
    let notice = $state("");
    let search = $state("");
    let levelFilter = $state<"all" | CreatorTrustLevel>("all");

    let formOpen = $state(false);
    let editingId = $state("");
    let saving = $state(false);
    let formName = $state("");
    let formAccounts = $state("");
    let formDomains = $state<string[]>([]);
    let formTrustLevel = $state<CreatorTrustLevel>("watch");
    let formPositioning = $state("");
    let formSponsorship = $state("");
    let formWorks = $state("");
    let formLastVerified = $state("");
    let formReminder = $state(true);
    let formTrail = $state<CreatorVerificationEvent[]>([]);
    let trailDate = $state("");
    let trailSummary = $state("");
    let trailBlockRef = $state("");
    let trailSourceUrl = $state("");

    const dueSet = $derived(new Set(snapshot.dueIds));

    const filteredRecords = $derived.by(() => {
        const q = search.trim().toLowerCase();
        return snapshot.records.filter((record) => {
            if (levelFilter !== "all" && record.trustLevel !== levelFilter) return false;
            if (!q) return true;
            const haystack = [
                record.name,
                record.positioning,
                record.sponsorshipNotes,
                ...record.domains,
                ...record.accounts.map((account) => `${platformLabel(account.platform)} ${account.handle} ${account.url}`),
            ].join(" ").toLowerCase();
            return haystack.includes(q);
        });
    });

    async function reload(): Promise<void> {
        loading = true;
        try {
            snapshot = await loadCreatorTrustSnapshot(plugin);
        } catch (cause) {
            error = text("creatorLoadFailed", "信任博主加载失败：{error}", { error: cause instanceof Error ? cause.message : String(cause) });
        } finally {
            loading = false;
        }
    }

    onMount(() => {
        void reload();
    });

    function resetForm(): void {
        editingId = "";
        formName = "";
        formAccounts = "";
        formDomains = [];
        formTrustLevel = "watch";
        formPositioning = "";
        formSponsorship = "";
        formWorks = "";
        formLastVerified = "";
        formReminder = true;
        formTrail = [];
        trailDate = "";
        trailSummary = "";
        trailBlockRef = "";
        trailSourceUrl = "";
    }

    function openCreate(): void {
        resetForm();
        error = "";
        notice = "";
        formOpen = true;
    }

    function openEdit(record: CreatorTrustRecord): void {
        resetForm();
        editingId = record.id;
        formName = record.name;
        formAccounts = record.accounts
            .map((account) => [account.platform, account.url, account.handle].filter(Boolean).join("|"))
            .join("\n");
        formDomains = record.domains.slice();
        formTrustLevel = record.trustLevel;
        formPositioning = record.positioning;
        formSponsorship = record.sponsorshipNotes;
        formWorks = record.representativeWorks
            .map((work) => [work.title, work.url].filter(Boolean).join("|"))
            .join("\n");
        formLastVerified = record.lastVerifiedDate;
        formReminder = record.verificationReminderEnabled;
        formTrail = record.verificationTrail.map((event) => ({ ...event }));
        error = "";
        notice = "";
        formOpen = true;
    }

    function closeForm(): void {
        formOpen = false;
        resetForm();
    }

    function toggleDomain(value: string): void {
        formDomains = formDomains.includes(value)
            ? formDomains.filter((item) => item !== value)
            : [...formDomains, value];
    }

    function addTrailEvent(): void {
        const summary = trailSummary.trim();
        const blockRef = trailBlockRef.trim().replace(/^\(\(\s*/, "").replace(/\s*\)\)$/, "");
        if (!summary && !blockRef) return;
        const event: CreatorVerificationEvent = {
            id: `evt-${Date.now().toString(36)}-${formTrail.length + 1}`,
            date: trailDate || toLocalDateKey(new Date()),
            summary,
            blockRef,
            sourceUrl: trailSourceUrl.trim(),
        };
        formTrail = [event, ...formTrail].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
        trailSummary = "";
        trailBlockRef = "";
        trailSourceUrl = "";
    }

    function removeTrailEvent(id: string): void {
        formTrail = formTrail.filter((event) => event.id !== id);
    }

    function parseAccountLines(raw: string): Array<{ platform?: string; url?: string; handle?: string }> {
        const out: Array<{ platform?: string; url?: string; handle?: string }> = [];
        for (const line of raw.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)) {
            const parts = line.split(/[|｜]/).map((item) => item.trim()).filter(Boolean);
            if (parts.length >= 3) out.push({ platform: parts[0], url: parts[1], handle: parts[2] });
            else if (parts.length === 2) {
                if (/^(https?:\/\/|\/\/)/i.test(parts[1]) || parts[1].includes(".") || parts[1].includes("/")) {
                    out.push({ platform: parts[0], url: parts[1] });
                } else {
                    out.push({ url: parts[0], handle: parts[1] });
                }
            } else if (parts.length === 1) {
                const single = parts[0];
                const knownPlatform = CREATOR_PLATFORMS.some((platform) => platform === single.toLowerCase())
                    || Object.keys(PLATFORM_LABELS).some((key) => key !== "other" && platformLabel(key) === single);
                if (knownPlatform) out.push({ platform: single });
                else out.push({ url: single });
            }
        }
        return out;
    }

    function parseWorkLines(raw: string): Array<{ title: string; url: string }> {
        const out: Array<{ title: string; url: string }> = [];
        for (const line of raw.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)) {
            const parts = line.split(/[|｜]/).map((item) => item.trim());
            if (parts.length >= 2) out.push({ title: parts[0], url: parts.slice(1).join("|") });
            else if (/^(https?:\/\/|\/\/)/i.test(line)) out.push({ title: line, url: line });
            else out.push({ title: line, url: "" });
        }
        return out;
    }

    async function save(): Promise<void> {
        if (saving) return;
        const name = formName.trim();
        if (!name) {
            error = text("creatorNameRequired", "博主名称为必填项");
            return;
        }
        saving = true;
        error = "";
        notice = "";
        try {
            if (!facade.settings) throw new Error("workspace not ready");
            await saveCreatorTrustRecord(plugin, facade.settings, {
                ...(editingId ? { id: editingId } : {}),
                name,
                accounts: parseAccountLines(formAccounts),
                domains: formDomains.slice(),
                trustLevel: formTrustLevel,
                positioning: formPositioning.trim(),
                verificationTrail: formTrail.slice(),
                sponsorshipNotes: formSponsorship.trim(),
                representativeWorks: parseWorkLines(formWorks),
                lastVerifiedDate: formLastVerified,
                verificationReminderEnabled: formReminder,
            });
            notice = text("creatorSaved", "已保存到思源文档（一人一档纯 Markdown）");
            closeForm();
            await reload();
        } catch (cause) {
            error = text("creatorSaveFailed", "保存失败：{error}", { error: cause instanceof Error ? cause.message : String(cause) });
        } finally {
            saving = false;
        }
    }

    async function removeRecord(record: CreatorTrustRecord): Promise<void> {
        const confirmed = await confirmDialog({
            title: text("creatorDelete", "删除"),
            message: text("creatorDeleteConfirm", "确认删除这条信任博主记录？（思源文档保留）"),
            confirmLabel: text("common.delete", "删除"),
            cancelLabel: text("common.cancel", "取消"),
            danger: true,
        });
        if (!confirmed) return;
        error = "";
        notice = "";
        try {
            await deleteCreatorTrustRecord(plugin, record.id);
            notice = text("creatorDeleted", "已删除信任博主记录");
            if (editingId === record.id) closeForm();
            await reload();
        } catch (cause) {
            error = text("creatorSaveFailed", "保存失败：{error}", { error: cause instanceof Error ? cause.message : String(cause) });
        }
    }

    async function markVerified(record: CreatorTrustRecord): Promise<void> {
        error = "";
        notice = "";
        try {
            if (!facade.settings) throw new Error("workspace not ready");
            await saveCreatorTrustRecord(plugin, facade.settings, {
                ...record,
                lastVerifiedDate: toLocalDateKey(new Date()),
                verificationReminderEnabled: true,
            } as any);
            notice = text("creatorSaved", "已保存到思源文档（一人一档纯 Markdown）");
            await reload();
        } catch (cause) {
            error = text("creatorSaveFailed", "保存失败：{error}", { error: cause instanceof Error ? cause.message : String(cause) });
        }
    }

    function openDoc(record: CreatorTrustRecord): void {
        if (record.docId && typeof facade.openDoc === "function") void facade.openDoc(record.docId);
    }
</script>

<div class="lvct-creator-trust" data-testid="creator-trust-view" style="display: flex; flex-direction: column; gap: 14px; padding: 4px 0 24px;">
    <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;">
        <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
            <input
                class="b3-text-field"
                type="search"
                aria-label={text("creatorSearchPlaceholder", "搜索博主名称、领域、平台或账号")}
                placeholder={text("creatorSearchPlaceholder", "搜索博主名称、领域、平台或账号")}
                bind:value={search}
                style="min-width: 220px;"
            />
            <select class="b3-select" aria-label={text("creatorTrustLevelLabel", "信任等级")} bind:value={levelFilter} style="width: auto;">
                <option value="all">{text("creatorFilterAll", "全部等级")}</option>
                {#each CREATOR_TRUST_LEVELS as meta (meta.value)}
                    <option value={meta.value}>{meta.emoji} {levelLabel(meta.value)}</option>
                {/each}
            </select>
            <span style="color: var(--b3-theme-on-surface-variant, var(--b3-theme-on-surface));">
                {text("creatorTotal", "共 {count} 位信任博主", { count: snapshot.records.length })}
            </span>
            {#if snapshot.dueCount > 0}
                <span style="color: var(--b3-theme-primary);">
                    {text("creatorDueCount", "{count} 位待核验", { count: snapshot.dueCount })}
                </span>
            {/if}
        </div>
        <button type="button" class="b3-button b3-button--primary" data-testid="creator-add-button" onclick={openCreate}>
            {text("creatorAddNew", "新增博主")}
        </button>
    </div>

    {#if error}
        <div role="alert" data-testid="creator-error" style="color: var(--b3-theme-error); padding: 8px 10px; border: 1px solid var(--b3-theme-error); border-radius: 6px;">
            {error}
        </div>
    {/if}
    {#if notice}
        <div role="status" data-testid="creator-notice" style="color: var(--b3-theme-primary); padding: 8px 10px; border: 1px solid var(--b3-border-color); border-radius: 6px;">
            {notice}
        </div>
    {/if}

    {#if formOpen}
        <form
            data-testid="creator-trust-form"
            onsubmit={(event) => { event.preventDefault(); void save(); }}
            style="border: 1px solid var(--b3-border-color); border-radius: 8px; padding: 14px; display: flex; flex-direction: column; gap: 12px; background: var(--b3-theme-surface);"
        >
            <h2 style="margin: 0;">
                {editingId ? text("creatorEditTitle", "编辑信任博主") : text("creatorNewTitle", "新增信任博主")}
            </h2>

            <label for="creator-name-input" style="display: flex; flex-direction: column; gap: 4px;">
                <span>{text("creatorNameLabel", "博主名称")} *</span>
                <input
                    id="creator-name-input"
                    class="b3-text-field"
                    data-testid="creator-name-input"
                    type="text"
                    required
                    aria-label={text("creatorNameLabel", "博主名称")}
                    placeholder={text("creatorNamePlaceholder", "必填，例如：某财经主理人")}
                    bind:value={formName}
                />
            </label>

            <label for="creator-accounts-input" style="display: flex; flex-direction: column; gap: 4px;">
                <span>{text("creatorAccountsLabel", "多平台账号与主页链接")}</span>
                <textarea
                    id="creator-accounts-input"
                    class="b3-text-field"
                    data-testid="creator-accounts-input"
                    rows="3"
                    aria-label={text("creatorAccountsLabel", "多平台账号与主页链接")}
                    placeholder={text("creatorAccountsPlaceholder", "每行一个：平台|主页链接|账号，或直接粘贴主页链接")}
                    bind:value={formAccounts}
                ></textarea>
            </label>

            <div data-testid="creator-domains-group" role="group" aria-label={text("creatorDomainsLabel", "内容领域（可多选）")} style="display: flex; flex-direction: column; gap: 6px;">
                <span>{text("creatorDomainsLabel", "内容领域（可多选）")}</span>
                <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                    {#each DOMAIN_OPTIONS as option (option.value)}
                        <button
                            type="button"
                            class="b3-button b3-button--outline"
                            aria-pressed={formDomains.includes(option.value)}
                            style={formDomains.includes(option.value) ? "border-color: var(--b3-theme-primary); color: var(--b3-theme-primary);" : ""}
                            onclick={() => toggleDomain(option.value)}
                        >{domainLabel(option.value)}</button>
                    {/each}
                </div>
            </div>

            <div data-testid="creator-trust-level-group" role="group" aria-label={text("creatorTrustLevelLabel", "信任等级")} style="display: flex; flex-direction: column; gap: 6px;">
                <span>{text("creatorTrustLevelLabel", "信任等级")}</span>
                <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                    {#each CREATOR_TRUST_LEVELS as meta (meta.value)}
                        <button
                            type="button"
                            class="b3-button b3-button--outline"
                            data-testid={`creator-level-${meta.value}`}
                            aria-pressed={formTrustLevel === meta.value}
                            style={formTrustLevel === meta.value ? `border-color: ${levelColor(meta.value)}; color: ${levelColor(meta.value)};` : ""}
                            onclick={() => (formTrustLevel = meta.value)}
                        >{meta.emoji} {levelLabel(meta.value)}</button>
                    {/each}
                </div>
            </div>

            <label for="creator-positioning-input" style="display: flex; flex-direction: column; gap: 4px;">
                <span>{text("creatorPositioningLabel", "一句话定位")}</span>
                <input
                    id="creator-positioning-input"
                    class="b3-text-field"
                    data-testid="creator-positioning-input"
                    type="text"
                    aria-label={text("creatorPositioningLabel", "一句话定位")}
                    placeholder={text("creatorPositioningPlaceholder", "擅长什么、代表什么视角")}
                    bind:value={formPositioning}
                />
            </label>

            <details data-testid="creator-verification-area" style="border: 1px solid var(--b3-border-color); border-radius: 6px; padding: 8px 10px;">
                <summary style="cursor: pointer;">{text("creatorAdvancedSummary", "核验档案与依据（证据链、恰饭立场、代表作品、最近核验日期）")}</summary>
                <div style="display: flex; flex-direction: column; gap: 10px; padding-top: 10px;">
                    <div style="display: flex; flex-direction: column; gap: 6px;">
                        <strong>{text("creatorVerificationTrailLabel", "信任依据与核验时间线")}</strong>
                        {#if formTrail.length === 0}
                            <span>{text("creatorTrailEmpty", "暂无核验记录")}</span>
                        {:else}
                            <ul data-testid="creator-trail-list" style="margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px;">
                                {#each formTrail as event (event.id)}
                                    <li data-testid="creator-trail-item">
                                        <span>{event.date || "—"}</span>
                                        {#if event.summary}<span> · {event.summary}</span>{/if}
                                        {#if event.blockRef}<code data-testid="creator-trail-blockref">(({event.blockRef}))</code>{/if}
                                        {#if event.sourceUrl}<span> · {event.sourceUrl}</span>{/if}
                                        <button type="button" class="b3-button b3-button--outline" style="margin-left: 6px;" onclick={() => removeTrailEvent(event.id)}>{text("creatorTrailRemove", "移除")}</button>
                                    </li>
                                {/each}
                            </ul>
                        {/if}
                        <div style="display: flex; flex-wrap: wrap; gap: 6px; align-items: end;">
                            <label for="creator-trail-date" style="display: flex; flex-direction: column; gap: 2px;">
                                <span>{text("creatorTrailDate", "核验日期")}</span>
                                <input id="creator-trail-date" class="b3-text-field" type="date" aria-label={text("creatorTrailDate", "核验日期")} bind:value={trailDate} />
                            </label>
                            <label for="creator-trail-summary" style="display: flex; flex-direction: column; gap: 2px; flex: 1 1 180px;">
                                <span>{text("creatorTrailSummary", "证据摘要")}</span>
                                <input id="creator-trail-summary" class="b3-text-field" type="text" aria-label={text("creatorTrailSummary", "证据摘要")} placeholder={text("creatorTrailSummaryPlaceholder", "例如：连续 3 年追踪同一赛道，观点可复核")} bind:value={trailSummary} />
                            </label>
                            <label for="creator-trail-blockref" style="display: flex; flex-direction: column; gap: 2px;">
                                <span>{text("creatorTrailBlockRef", "思源原文块引用（blockId）")}</span>
                                <input id="creator-trail-blockref" class="b3-text-field" type="text" aria-label={text("creatorTrailBlockRef", "思源原文块引用（blockId）")} bind:value={trailBlockRef} />
                            </label>
                            <label for="creator-trail-url" style="display: flex; flex-direction: column; gap: 2px;">
                                <span>{text("creatorTrailSourceUrl", "来源链接")}</span>
                                <input id="creator-trail-url" class="b3-text-field" type="url" aria-label={text("creatorTrailSourceUrl", "来源链接")} bind:value={trailSourceUrl} />
                            </label>
                            <button type="button" class="b3-button b3-button--outline" data-testid="creator-trail-add" onclick={addTrailEvent}>{text("creatorTrailAdd", "添加核验记录")}</button>
                        </div>
                    </div>

                    <label for="creator-sponsorship" style="display: flex; flex-direction: column; gap: 4px;">
                        <span>{text("creatorSponsorshipLabel", "恰饭 / 赞助 / 立场偏向备注")}</span>
                        <textarea id="creator-sponsorship" class="b3-text-field" aria-label={text("creatorSponsorshipLabel", "恰饭 / 赞助 / 立场偏向备注")} rows="2" placeholder={text("creatorSponsorshipPlaceholder", "记录带货、恰饭、投资持仓或立场偏向")} bind:value={formSponsorship}></textarea>
                    </label>

                    <label for="creator-works" style="display: flex; flex-direction: column; gap: 4px;">
                        <span>{text("creatorWorksLabel", "代表作品链接")}</span>
                        <textarea id="creator-works" class="b3-text-field" aria-label={text("creatorWorksLabel", "代表作品链接")} rows="2" placeholder={text("creatorWorksPlaceholder", "每行一个：标题|链接")} bind:value={formWorks}></textarea>
                    </label>

                    <div style="display: flex; flex-wrap: wrap; gap: 12px; align-items: end;">
                        <label for="creator-last-verified" style="display: flex; flex-direction: column; gap: 2px;">
                            <span>{text("creatorLastVerifiedLabel", "最近核验日期")}</span>
                            <input id="creator-last-verified" class="b3-text-field" type="date" aria-label={text("creatorLastVerifiedLabel", "最近核验日期")} bind:value={formLastVerified} />
                        </label>
                        <label style="display: inline-flex; align-items: center; gap: 6px;">
                            <input type="checkbox" bind:checked={formReminder} />
                            <span>{text("creatorReminderLabel", "每 90 天低频核验提醒")}</span>
                        </label>
                    </div>
                </div>
            </details>

            <div style="display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end;">
                <button type="button" class="b3-button b3-button--outline" onclick={closeForm} disabled={saving}>{text("creatorCancel", "取消")}</button>
                <button type="submit" class="b3-button b3-button--primary" data-testid="creator-save-button" disabled={saving}>
                    {saving ? text("creatorSaving", "保存中...") : text("creatorSave", "保存博主")}
                </button>
            </div>
        </form>
    {/if}

    {#if loading}
        <div role="status">{text("creatorLoading", "正在加载信任博主...")}</div>
    {:else if snapshot.records.length === 0}
        <div data-testid="creator-empty" style="padding: 20px; text-align: center; border: 1px dashed var(--b3-border-color); border-radius: 8px;">
            {text("creatorEmpty", "还没有信任博主记录，点击「新增博主」开始建档")}
        </div>
    {:else if filteredRecords.length === 0}
        <div data-testid="creator-no-match" style="padding: 20px; text-align: center; border: 1px dashed var(--b3-border-color); border-radius: 8px;">
            {text("creatorNoMatch", "没有匹配的博主")}
        </div>
    {:else}
        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax({isMobile ? 260 : 320}px, 1fr)); gap: 12px;">
            {#each filteredRecords as record (record.id)}
                <article
                    class="lvct-creator-trust__card"
                    data-testid="creator-card"
                    data-creator-id={record.id}
                    style={`border: 1px solid var(--b3-border-color); border-left: 4px solid ${levelColor(record.trustLevel)}; border-radius: 8px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; background: var(--b3-theme-surface);`}
                >
                    <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px; justify-content: space-between;">
                        <strong data-testid="creator-name">{record.name}</strong>
                        <span data-testid="creator-badge" style={`color: ${levelColor(record.trustLevel)}; font-weight: 600;`}>
                            {levelEmoji(record.trustLevel)} {levelLabel(record.trustLevel)}
                        </span>
                    </div>
                    {#if dueSet.has(record.id)}
                        <div data-testid="creator-due-badge" style="display: flex; align-items: center; gap: 6px; color: var(--b3-theme-primary);">
                            <span>{text("creatorDueBadge", "已到 90 天核验期")}</span>
                            <button type="button" class="b3-button b3-button--outline" onclick={() => void markVerified(record)}>{text("creatorMarkVerified", "标记今日已核验")}</button>
                        </div>
                    {/if}
                    {#if record.positioning}
                        <p style="margin: 0;">{record.positioning}</p>
                    {/if}
                    {#if record.domains.length > 0}
                        <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                            {#each record.domains as domain (domain)}
                                <span style="border: 1px solid var(--b3-border-color); border-radius: 999px; padding: 1px 8px;">{domainLabel(domain)}</span>
                            {/each}
                        </div>
                    {/if}
                    {#if record.accounts.length > 0}
                        <div style="display: flex; flex-direction: column; gap: 4px;">
                            {#each record.accounts as account (account.id)}
                                {#if account.url}
                                    <a href={account.url} target="_blank" rel="noopener noreferrer" style="color: var(--b3-theme-primary); word-break: break-all;">
                                        {platformLabel(account.platform)}{account.handle ? ` · ${account.handle}` : ""}
                                    </a>
                                {:else}
                                    <span>{platformLabel(account.platform)}{account.handle ? ` · ${account.handle}` : ""}</span>
                                {/if}
                            {/each}
                        </div>
                    {/if}
                    {#if record.lastVerifiedDate}
                        <div>{text("creatorLastVerifiedLabel", "最近核验日期")}：{record.lastVerifiedDate}</div>
                    {/if}
                    <div style="display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; margin-top: auto;">
                        {#if record.docId}
                            <button type="button" class="b3-button b3-button--outline" onclick={() => openDoc(record)}>{text("creatorOpenDoc", "打开文档")}</button>
                        {/if}
                        <button type="button" class="b3-button b3-button--outline" data-testid="creator-edit-button" onclick={() => openEdit(record)}>{text("creatorEditTitle", "编辑信任博主")}</button>
                        <button type="button" class="b3-button b3-button--outline" data-testid="creator-delete-button" onclick={() => void removeRecord(record)}>{text("creatorDelete", "删除")}</button>
                    </div>
                </article>
            {/each}
        </div>
    {/if}
</div>
