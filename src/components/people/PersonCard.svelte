<script lang="ts">
    /** 联系人卡片（列表默认视图） */
    import type { ContactSummary } from "../../domain/person";
    import { nextBirthday } from "../../domain/occasions";
    import { formatRelativeInteraction } from "../../domain/format";
    import { computeRelationshipHealth } from "../../domain/cadence";
    import { ExternalLink, Phone, MessageCircle, Mail, Network, Star, MessageSquarePlus, Copy } from "@lucide/svelte";
    import { profileText, primaryContactOrgDisplay } from "../../domain/people-profiles";
    import { copyPlainText } from "../../shared/clipboard";
    import { extractNormalizedRegion } from "../../domain/region";
    import type { PersonCardField } from "../../domain/preferences";
    import { onDestroy } from "svelte";
    import { lvLaunchpad } from "../../libs/lv-notice-kit";
    import { resolveAvatarUrl } from "../../shared/avatar-processor";
    import type { KinshipSearchHit } from "../../domain/contact-search";
    import { maskPhone, maskWechat, maskEmail } from "../../domain/privacy-mask";
    import { translateText } from "../../domain/translation";

    let {
        person,
        onOpen,
        selected = false,
        active = false,
        onToggleSelected,
        onOpenPersonDoc,
        onOpenGraphPerson,
        onOpenActivity,
        starred = false,
        onToggleStarred,
        recent,
        recentUnknown = false,
        orgLine = "",
        cadenceDays = 30,
        cadencePaused = false,
        compact = false,
        cardFields,
        isMobile = false,
        kinshipHits = [],
        privacyShield = false,
        i18n,
    }: {
        person: ContactSummary;
        onOpen: (person: ContactSummary) => void;
        selected?: boolean;
        active?: boolean;
        onToggleSelected?: (selected: boolean) => void;
        onOpenPersonDoc?: (docId: string) => void;
        onOpenGraphPerson?: (docId: string) => void;
        onOpenActivity?: (person: ContactSummary) => void;
        starred?: boolean;
        onToggleStarred?: (starred: boolean) => void;
        recent?: { occurredAt: number; localDate: string; count?: number };
        recentUnknown?: boolean;
        /** B12：单位显示串（组织名 · 部门，来自成员索引投影） */
        orgLine?: string;
        cadenceDays?: number;
        cadencePaused?: boolean;
        compact?: boolean;
        /** IDEA-06：卡片可见字段配置 */
        cardFields?: readonly PersonCardField[];
        /** Mobile Spec v1：手机端呈现行内快拨（电话/复制手机号）按钮 */
        isMobile?: boolean;
        /** 搜索命中该联系人的亲属树成员时展示关联命中提示 */
        kinshipHits?: readonly KinshipSearchHit[];
        /** 隐私保护盾：名片上的手机/微信/邮箱默认遮罩，点击显形 5 秒 */
        privacyShield?: boolean;
        i18n?: Readonly<Record<string, string>>;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    const kinshipHitSummary = $derived.by(() => {
        if (!kinshipHits?.length) return "";
        return kinshipHits.map((k) => (k.relationLabel ? `${k.name}（${k.relationLabel}）` : k.name)).join("、");
    });

    const isFieldVisible = $derived((field: PersonCardField) => {
        return !cardFields || cardFields.includes(field);
    });
    const regionInfo = $derived(extractNormalizedRegion(person as any));
    const regionText = $derived(regionInfo.city && regionInfo.city !== "未知" ? regionInfo.city : "");
    const workText = $derived.by(() => {
        if (orgLine) return orgLine;
        const primary = primaryContactOrgDisplay(person, "work");
        if (primary) return primary;
        const w = profileText(person.profile, "work");
        return w && w !== "—" && w !== "未填写" && w !== "尚未核实" && w !== "组织归属尚未核实" ? w : "";
    });
    const cardSubtitle = $derived.by(() => {
        const parts: string[] = [];
        if (isFieldVisible("org") && workText) parts.push(workText);
        if (isFieldVisible("region") && regionText) parts.push(regionText);
        if (parts.length === 0 && isFieldVisible("tags") && person.tags?.length) {
            parts.push(person.tags.slice(0, 2).join(" · "));
        }
        return parts.join(" · ");
    });

    function telHref(phone: string): string {
        return `tel:${phone}`;
    }

    function mailHref(email: string): string {
        return `mailto:${email}`;
    }

    const birthday = $derived(nextBirthday(person.birthday, person.isLunar, new Date(), Boolean(person.lunarLeap)));
    const upcomingBirthday = $derived(birthday && birthday.daysUntil <= 30 ? birthday : undefined);
    const recentLabel = $derived.by(() => {
        if (recentUnknown) return "最近互动待核实";
        if (!recent) return "暂无互动";
        const today = new Date();
        const day = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
        const then = new Date(`${recent.localDate}T00:00:00`).getTime();
        return formatRelativeInteraction(Math.round((day - then) / 86400000));
    });
    const health = $derived(computeRelationshipHealth({
        cadenceDays,
        lastInteractionTime: recent?.occurredAt,
        paused: cadencePaused,
    }));

    let alive = true;
    let copyingWechat = false;
    let wechatCopied = $state(false);
    let wechatTimer: ReturnType<typeof setTimeout> | null = null;
    let copyingEmail = false;
    let emailCopied = $state(false);
    let emailTimer: ReturnType<typeof setTimeout> | null = null;
    let phoneCopied = $state(false);
    let phoneCopyTimer: ReturnType<typeof setTimeout> | null = null;
    let privacyRevealed = $state(false);
    let privacyRevealTimer: ReturnType<typeof setTimeout> | null = null;
    const privacyMasked = $derived(Boolean(privacyShield && !privacyRevealed));

    /** 隐私盾：点击名片上的脱敏值临时显形 5 秒，随后自动重新遮罩 */
    function revealPrivacy(event: Event): void {
        event.stopPropagation();
        if (!privacyShield) return;
        privacyRevealed = true;
        if (privacyRevealTimer) clearTimeout(privacyRevealTimer);
        privacyRevealTimer = setTimeout(() => {
            privacyRevealed = false;
            privacyRevealTimer = null;
        }, 5000);
    }
    /** Mobile Spec v1：行内快拨复制手机号——触感反馈 + 原位微动效反馈 */
    async function copyPhoneQuick(): Promise<void> {
        if (!person.phone || !alive) return;
        lvLaunchpad.haptic(10);
        try {
            await copyPlainText(person.phone);
            if (!alive) return;
            phoneCopied = true;
            if (phoneCopyTimer) clearTimeout(phoneCopyTimer);
            phoneCopyTimer = setTimeout(() => {
                if (alive) phoneCopied = false;
            }, 1500);
        } catch (err) {
            console.warn("[LvContacts] 名册卡片复制手机号失败", err);
        }
    }

    function quickCall(): void {
        lvLaunchpad.haptic(10);
    }

    async function copyWechat(event: Event): Promise<void> {
        event.stopPropagation();
        if (!person.wechat || copyingWechat || !alive) return;
        copyingWechat = true;
        try {
            await copyPlainText(person.wechat);
            if (!alive) return;
            wechatCopied = true;
            if (wechatTimer) clearTimeout(wechatTimer);
            wechatTimer = setTimeout(() => {
                if (alive) wechatCopied = false;
            }, 1500);
        } catch (err) {
            console.warn("[LvContacts] 名册卡片复制微信失败", err);
        } finally {
            copyingWechat = false;
        }
    }

    async function copyEmail(event: Event): Promise<void> {
        event.stopPropagation();
        if (!person.email || copyingEmail || !alive) return;
        copyingEmail = true;
        try {
            await copyPlainText(person.email);
            if (!alive) return;
            emailCopied = true;
            if (emailTimer) clearTimeout(emailTimer);
            emailTimer = setTimeout(() => {
                if (alive) emailCopied = false;
            }, 1500);
        } catch (err) {
            console.warn("[LvContacts] 名册卡片复制邮箱失败", err);
        } finally {
            copyingEmail = false;
        }
    }

    onDestroy(() => {
        alive = false;
        if (wechatTimer) clearTimeout(wechatTimer);
        if (emailTimer) clearTimeout(emailTimer);
        if (phoneCopyTimer) clearTimeout(phoneCopyTimer);
        if (privacyRevealTimer) clearTimeout(privacyRevealTimer);
    });
</script>

<!-- 卡片保留鼠标快捷打开；tabindex 仅用于关闭详情后恢复焦点，键盘入口是独立详情按钮。 -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<article
    class="lvct-person-card"
    class:lvct-person-card--active={active}
    class:lvct-person-card--compact={compact}
    tabindex="-1"
    aria-label={`${person.name}，联系人`}
    data-person-item-id={person.itemId}
    onclick={(event) => { event.currentTarget.focus({ preventScroll: true }); onOpen(person); }}
>
    {#if compact}
        <!-- 紧凑模式：极简高密度单/双行名片（去药丸海与冗余按钮） -->
        <div class="lvct-person-card__compact-body">
            <div class="lvct-person-card__compact-line lvct-person-card__compact-line--primary">
                {#if onToggleSelected}
                    <label class="lvct-person-card__select-hit-area" onclick={(event) => event.stopPropagation()}>
                        <input
                            class="lvct-person-card__select"
                            type="checkbox"
                            aria-label={`选择 ${person.name}`}
                            checked={selected}
                            onclick={(event) => event.stopPropagation()}
                            onchange={(event) => onToggleSelected?.((event.currentTarget as HTMLInputElement).checked)}
                        />
                    </label>
                {/if}
                <button type="button" class="lvct-person-card__compact-open" aria-label={`查看 ${person.name} 的详情`} onclick={(event) => { event.stopPropagation(); onOpen(person); }}>
                    <span class="lvct-person-card__avatar lvct-person-card__avatar--sm" data-group={person.group || "未分组"}>
                        {#if person.avatar}
                            <img src={resolveAvatarUrl(person.avatar)} alt="" class="lvct-avatar-img" />
                        {:else}
                            {person.name.slice(0, 1)}
                        {/if}
                    </span>
                    <span class="lvct-person-card__compact-name-wrap">
                        <strong class="lvct-person-card__name" title={person.name}>{person.name}</strong>
                        {#if kinshipHitSummary}
                            <span class="lvct-person-card__kinship-hit" title={`亲属关联命中：${kinshipHitSummary}`}>{text("c3_1254_contacts_person_kinshipLabel", "亲属关联：")}{kinshipHitSummary}</span>
                        {:else if workText || (isFieldVisible("tags") && person.group)}
                            <span class="lvct-person-card__compact-org font-size-11" title={workText || person.group}>{workText || person.group}</span>
                        {/if}
                    </span>
                </button>
                {#if privacyMasked && (person.phone || person.wechat)}
                    <button
                        type="button"
                        class="lvct-person-card__compact-phone font-size-11 lvct-mono lvct-person-card__privacy-reveal"
                        title="隐私盾已开启，点击显形 5 秒"
                        onclick={revealPrivacy}
                    >{person.phone ? maskPhone(person.phone) : maskWechat(person.wechat)}</button>
                {:else if person.phone || person.wechat}
                    <span class="lvct-person-card__compact-phone font-size-11 lvct-mono">{person.phone || person.wechat}</span>
                {/if}
            </div>

            <div class="lvct-person-card__compact-line lvct-person-card__compact-line--secondary">
                <div class="lvct-person-card__compact-meta">
                    <span class="lvct-person-card__health" class:is-warn={health.overdue || health.level === "cold" || health.level === "cool"}>
                        <span class="lvct-person-card__health-dot" class:is-warn={health.overdue || health.level === "cold" || health.level === "cool"}></span>
                        <span>{recentLabel}</span>
                    </span>
                    {#if isFieldVisible("birthday") && upcomingBirthday}
                        <span class="lvct-person-card__bday-hint font-size-10">· {upcomingBirthday.daysUntil === 0 ? "今天生日" : `生日 ${upcomingBirthday.daysUntil} 天后`}</span>
                    {/if}
                </div>
                <div class="lvct-person-card__compact-actions" role="presentation" onclick={(event) => event.stopPropagation()}>
                    {#if onOpenActivity}
                        <button type="button" class="lvct-person-card__open-doc" title={`为 ${person.name} 记一笔互动`} aria-label={`为 ${person.name} 记一笔互动`} onclick={() => onOpenActivity?.(person)}><MessageSquarePlus size={14} strokeWidth={1.6} /></button>
                    {/if}
                </div>
            </div>
        </div>
    {:else}
        <!-- 扁平极简名片（4 视觉锚点上限，查看态零空占位） -->
        <div class="lvct-person-card__top">
            {#if onToggleSelected}
                <label class="lvct-person-card__select-hit-area" onclick={(event) => event.stopPropagation()}>
                    <input
                        class="lvct-person-card__select"
                        type="checkbox"
                        aria-label={`选择 ${person.name}`}
                        checked={selected}
                        onclick={(event) => event.stopPropagation()}
                        onchange={(event) => onToggleSelected?.((event.currentTarget as HTMLInputElement).checked)}
                    />
                </label>
            {/if}
            <button type="button" class="lvct-person-card__details" aria-label={`查看 ${person.name} 的详情`} onclick={(event) => { event.stopPropagation(); onOpen(person); }}>
                <span class="lvct-person-card__avatar" data-group={person.group || "未分组"}>
                    {#if person.avatar}
                        <img src={resolveAvatarUrl(person.avatar)} alt="" class="lvct-avatar-img" />
                    {:else}
                        {person.name.slice(0, 1)}
                    {/if}
                </span>
                <span class="lvct-person-card__main">
                    <span class="lvct-person-card__name" title={person.name}>
                        <span class="lvct-person-card__name-text">{person.name}</span>
                        {#if person.isSelf}
                            <span class="lvct-p-role-chip">{text("c3_1254_contacts_person_self", "本人")}</span>
                        {:else if isFieldVisible("tags") && person.group}
                            <span class="lvct-p-role-chip">{person.group}</span>
                        {/if}
                    </span>
                    {#if cardSubtitle}
                        <span class="lvct-person-card__sub" title={cardSubtitle}>{cardSubtitle}</span>
                    {/if}
                    {#if kinshipHitSummary}
                        <span class="lvct-person-card__kinship-hit" title={`亲属关联命中：${kinshipHitSummary}`}>{text("c3_1254_contacts_person_kinshipHitLabel", "亲属关联命中：")}{kinshipHitSummary}</span>
                    {/if}
                </span>
            </button>
            {#if onToggleStarred}
                <button
                    type="button"
                    class="lvct-person-card__open-doc lvct-person-card__star-btn"
                    class:lvct-person-card__star-btn--active={starred}
                    title={starred ? "取消星标" : "设为星标常用"}
                    aria-label={starred ? `取消 ${person.name} 的星标` : `将 ${person.name} 设为星标`}
                    onclick={(event) => { event.stopPropagation(); onToggleStarred?.(!starred); }}
                >
                    <Star size={16} strokeWidth={1.6} fill={starred ? "#DFA953" : "none"} color={starred ? "#DFA953" : "currentColor"} />
                </button>
            {/if}
        </div>
        {#if (isFieldVisible("phone") && person.phone) || (isFieldVisible("wechat") && person.wechat) || (isFieldVisible("email") && person.email)}
            <div class="lvct-person-card__meta">
                {#if isFieldVisible("phone") && person.phone}
                    <div class="lvct-person-card__contact-item">
                        <span aria-hidden="true"><Phone size={13} strokeWidth={1.6} /></span>
                        {#if privacyMasked}
                            <button type="button" class="lvct-person-card__meta-value lvct-mono lvct-person-card__privacy-reveal" title="隐私盾已开启，点击显形 5 秒" onclick={revealPrivacy}>{maskPhone(person.phone)}</button>
                        {:else}
                            <a class="lvct-person-card__meta-value lvct-mono" href={telHref(person.phone)} onclick={(event) => event.stopPropagation()}>{person.phone}</a>
                        {/if}
                    </div>
                {:else if isFieldVisible("wechat") && person.wechat}
                    <div class="lvct-person-card__contact-item">
                        <span aria-hidden="true"><MessageCircle size={13} strokeWidth={1.6} /></span>
                        {#if privacyMasked}
                            <button type="button" class="lvct-person-card__meta-value lvct-mono lvct-person-card__privacy-reveal" title="隐私盾已开启，点击显形 5 秒" onclick={revealPrivacy}>{maskWechat(person.wechat)}</button>
                        {:else}
                            <span
                                class="lvct-person-card__meta-value lvct-mono"
                                class:lvct-text-success={wechatCopied}
                                role="button"
                                tabindex="0"
                                title={wechatCopied ? "微信号已复制到剪贴板" : "点击复制微信号"}
                                onclick={copyWechat}
                                onkeydown={(event) => {
                                    if (event.key === "Enter" || event.key === " ") {
                                        void copyWechat(event);
                                    }
                                }}
                            >{wechatCopied ? "已复制微信号 ✓" : person.wechat}</span>
                        {/if}
                    </div>
                {:else if isFieldVisible("email") && person.email}
                    <div class="lvct-person-card__contact-item">
                        <span aria-hidden="true"><Mail size={13} strokeWidth={1.6} /></span>
                        {#if privacyMasked}
                            <button type="button" class="lvct-person-card__meta-value lvct-mono lvct-person-card__privacy-reveal" title="隐私盾已开启，点击显形 5 秒" onclick={revealPrivacy}>{maskEmail(person.email)}</button>
                        {:else}
                            <a
                                class="lvct-person-card__meta-value lvct-mono"
                                class:lvct-text-success={emailCopied}
                                href={mailHref(person.email)}
                                title={emailCopied ? "邮箱已复制到剪贴板" : "点击发信（按住 Ctrl 点击复制）"}
                                onclick={(event) => {
                                    event.stopPropagation();
                                    if (event.ctrlKey || event.metaKey) {
                                        event.preventDefault();
                                        void copyEmail(event);
                                    }
                                }}
                            >{emailCopied ? "已复制邮箱 ✓" : person.email}</a>
                        {/if}
                    </div>
                {/if}
            </div>
        {/if}
        <div class="lvct-person-card__footer">
            <span class="lvct-person-card__health" class:is-warn={health.overdue || health.level === "cold" || health.level === "cool"}>
                <span class="lvct-person-card__health-dot" class:is-warn={health.overdue || health.level === "cold" || health.level === "cool"}></span>
                {#if isFieldVisible("recent")}
                    <span>{recentLabel}</span>
                {:else if isFieldVisible("birthday") && upcomingBirthday}
                    <span>{upcomingBirthday.daysUntil === 0 ? "今天生日" : `生日 ${upcomingBirthday.daysUntil} 天后`}</span>
                {/if}
            </span>
            {#if isFieldVisible("birthday") && upcomingBirthday && isFieldVisible("recent")}
                <span class="lvct-person-card__bday-hint">{upcomingBirthday.daysUntil === 0 ? "今天生日" : `生日 ${upcomingBirthday.daysUntil} 天后`}</span>
            {/if}
            <span class="lvct-person-card__actions" role="presentation" onclick={(event) => event.stopPropagation()}>
                {#if isMobile && person.phone}
                    <a
                        class="lvct-person-card__open-doc lvct-person-card__mobile-trail"
                        href={telHref(person.phone)}
                        onclick={(event) => { event.stopPropagation(); quickCall(); }}
                        aria-label={`拨打 ${person.name} 的电话`}
                        title="拨打电话"
                    ><Phone size={15} strokeWidth={1.6} /></a>
                    <button
                        type="button"
                        class="lvct-person-card__open-doc lvct-person-card__mobile-trail"
                        class:lvct-person-card__quick-copy--done={phoneCopied}
                        onclick={(event) => { event.stopPropagation(); void copyPhoneQuick(); }}
                        aria-label={`复制 ${person.name} 的手机号`}
                        title={phoneCopied ? "已复制" : "复制手机号"}
                    ><Copy size={14} strokeWidth={1.6} /></button>
                {/if}
                {#if !isMobile && onOpenActivity}
                    <button type="button" class="lvct-person-card__open-doc" title={`为 ${person.name} 记一笔互动`} aria-label={`为 ${person.name} 记一笔互动`} onclick={(event) => { event.stopPropagation(); onOpenActivity?.(person); }}><MessageSquarePlus size={16} strokeWidth={1.6} /></button>
                {/if}
                {#if !isMobile && onOpenGraphPerson}<button type="button" class="lvct-person-card__open-doc" title={`在关系图谱中查看 ${person.name}`} aria-label={`在关系图谱中查看 ${person.name}`} onclick={(event) => { event.stopPropagation(); onOpenGraphPerson?.(person.docId); }}><Network size={16} strokeWidth={1.6} /></button>{/if}
                {#if !isMobile && onOpenPersonDoc}<button type="button" class="lvct-person-card__open-doc" title={`打开 ${person.name} 的文档`} aria-label={`打开 ${person.name} 的文档`} onclick={(event) => { event.stopPropagation(); onOpenPersonDoc(person.docId); }}><ExternalLink size={16} strokeWidth={1.6} /></button>{/if}
            </span>
        </div>
    {/if}
</article>
