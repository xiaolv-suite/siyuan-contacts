<script lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    import type { ContactsPluginFacade } from "../../types";
    import type { ContactSummary } from "../../domain/person";
    import type { LvSearchResultItem } from "../../libs/lv-notice-kit";
    import { matchesContactQuery, findMatchedKinshipMembers, scoreOmniResult } from "../../domain/contact-search";
    import { Search, User, Building2, MessageSquare } from "@lucide/svelte";
    import { onDestroy, onMount, tick } from "svelte";
    import { translateText } from "../../domain/translation";
    import { requestErrorMessage } from "../../shared/error-presenter";

    let {
        facade,
        people,
        i18n,
        onOpenPerson,
        onOpenPersonActivity,
        onOpenOrg,
        onClose,
    }: {
        facade: ContactsPluginFacade;
        people: readonly ContactSummary[];
        i18n?: Readonly<Record<string, string>>;
        onOpenPerson: (person: ContactSummary) => void;
        onOpenPersonActivity: (person: ContactSummary) => void;
        onOpenOrg?: () => void;
        onClose: () => void;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    type ResultKind = "contact" | "interaction" | "org" | "other";

    /** UI-13：按稳定 id 前缀识别结果类别，避免 en_US 下分类文案本地化后误判。 */
    function resultKind(item: LvSearchResultItem): ResultKind {
        const id = String(item.id ?? "");
        if (id.startsWith("contact_")) return "contact";
        if (id.startsWith("interaction_")) return "interaction";
        if (id.startsWith("org_")) return "org";
        const category = String(item.category ?? "").trim();
        if (category === "联系人" || /^contact$/i.test(category)) return "contact";
        if (category === "互动记录" || /^interaction$/i.test(category)) return "interaction";
        if (category === "组织机构" || /^organi[sz]ation$/i.test(category)) return "org";
        return "other";
    }

    let keyword = $state("");
    let loading = $state(false);
    let searchError = $state("");
    let results = $state<LvSearchResultItem[]>([]);
    let inputEl = $state<HTMLInputElement | undefined>(undefined);
    let requestSeq = 0;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    onMount(async () => {
        await tick();
        inputEl?.focus();
    });

    onDestroy(() => {
        alive = false;
        requestSeq += 1;
        if (timer) clearTimeout(timer);
    });

    function buildLocalFallback(kw: string): LvSearchResultItem[] {
        const q = kw.trim();
        if (!q) return [];
        return people
            .filter((p) => matchesContactQuery(p, q))
            .map((person) => {
                const kinshipHits = findMatchedKinshipMembers(person, q);
                const kinshipNote = kinshipHits.length > 0
                    ? text("ui.omniKinshipHit", "亲属关联命中：{names}", {
                        names: kinshipHits.map((k) => (k.relationLabel
                            ? text("ui.omniKinshipMember", "{name}（{relation}）", { name: k.name, relation: k.relationLabel })
                            : k.name)).join(text("ui.listSeparator", "、")),
                    })
                    : "";
                const snippet = [kinshipNote, person.group, person.phone, person.wechat, ...person.tags].filter(Boolean).join(" · ");
                return {
                    id: `contact_${person.docId}`,
                    source: text("appNameShort", "人脉"),
                    category: text("ui.omniCategoryContact", "联系人"),
                    title: person.name,
                    snippet,
                    badge: kinshipNote && !person.group
                        ? text("ui.omniBadgeKinship", "亲属关联")
                        : (person.group || text("ui.omniCategoryContact", "联系人")),
                    linkBlockId: person.docId,
                    onClick: () => onOpenPerson(person),
                };
            })
            .sort((a, b) => scoreOmniResult(q, b.title, b.snippet, 0) - scoreOmniResult(q, a.title, a.snippet, 0))
            .slice(0, 15);
    }

    async function executeSearch(q: string) {
        const trimmed = q.trim();
        const seq = ++requestSeq;
        if (!trimmed) {
            results = [];
            searchError = "";
            loading = false;
            return;
        }
        loading = true;
        searchError = "";
        try {
            let items: LvSearchResultItem[];
            if (typeof facade.searchOmniContacts === "function") {
                items = await facade.searchOmniContacts(trimmed);
            } else {
                items = buildLocalFallback(trimmed);
            }
            if (!alive || seq !== requestSeq) return;
            results = items;
        } catch (err) {
            if (!alive || seq !== requestSeq) return;
            searchError = requestErrorMessage(err);
            results = buildLocalFallback(trimmed);
        } finally {
            if (alive && seq === requestSeq) loading = false;
        }
    }

    function handleInput() {
        if (timer) clearTimeout(timer);
        const q = keyword;
        if (!q.trim()) {
            requestSeq += 1;
            results = [];
            searchError = "";
            loading = false;
            return;
        }
        timer = setTimeout(() => {
            void executeSearch(q);
        }, 120);
    }

    function handleKeydown(event: KeyboardEvent) {
        if (isImeComposing(event)) return;
        if (event.key === "Enter") {
            event.preventDefault();
            if (timer) clearTimeout(timer);
            void executeSearch(keyword);
        }
    }

    function handleSelectResult(item: LvSearchResultItem) {
        const kind = resultKind(item);
        onClose();
        if (kind === "contact" && item.linkBlockId) {
            const matched = people.find((p) => p.docId === item.linkBlockId);
            if (matched) {
                onOpenPerson(matched);
                return;
            }
        }
        if (kind === "interaction" && item.linkBlockId) {
            const matched = people.find((p) => p.docId === item.linkBlockId);
            if (matched) {
                onOpenPersonActivity(matched);
                return;
            }
        }
        if (kind === "org") {
            if (item.linkBlockId && facade.openDoc) {
                void facade.openDoc(item.linkBlockId);
                return;
            }
            onOpenOrg?.();
            return;
        }
        void item.onClick?.();
    }
</script>

<div class="lvct-form lvct-mobile-search">
    <div class="lvct-mobile-search__bar">
        <Search size={15} strokeWidth={1.6} aria-hidden="true" />
        <input
            bind:this={inputEl}
            class="b3-text-field fn__block"
            type="search"
            aria-label={text("ui.omniSearchAria", "全局搜索联系人、组织与互动记录")}
            placeholder={text("ui.omniSearchPlaceholder", "搜索姓名、分组、电话、组织或互动内容…")}
            bind:value={keyword}
            oninput={handleInput}
            onkeydown={handleKeydown}
        />
    </div>

    {#if searchError}
        <div class="lvct-form__error" role="alert">
            {text("wb2_globalSearchError", "全局搜索失败，已显示本地联系人匹配结果：{err}", { err: searchError })}
        </div>
    {/if}
    <div class="lvct-mobile-search__results">
        {#if !keyword.trim()}
            <p class="ft__smaller ft__on-surface">{text("c3_1254_contacts_c4_033", "输入关键词秒搜联系人档案、组织机构与历史互动记录。")}</p>
        {:else if loading}
            <p class="ft__smaller ft__on-surface" role="status">{text("c3_1254_contacts_c4_034", "正在检索…")}</p>
        {:else if results.length === 0}
            <p class="ft__smaller ft__on-surface" role="status">{text("c3_1254_contacts_c4_035", "未找到与「")}{keyword.trim()}{text("c3_1254_contacts_c4_036", "」匹配的联系人、组织或记录。")}</p>
        {:else}
            {#each results as item (item.id)}
                <button
                    type="button"
                    class="lvct-mobile-search__item"
                    onclick={() => handleSelectResult(item)}
                >
                    <span class="lvct-mobile-search__icon" aria-hidden="true">
                        {#if resultKind(item) === "org"}<Building2 size={14} strokeWidth={1.6} />
                        {:else if resultKind(item) === "interaction"}<MessageSquare size={14} strokeWidth={1.6} />
                        {:else}<User size={14} strokeWidth={1.6} />{/if}
                    </span>
                    <span class="lvct-mobile-search__text">
                        <b>{item.title}</b>
                        {#if item.snippet}<small>{item.snippet}</small>{/if}
                    </span>
                    {#if item.badge}
                        <span class="lvct-chip">{item.badge}</span>
                    {/if}
                </button>
            {/each}
        {/if}
    </div>
</div>
