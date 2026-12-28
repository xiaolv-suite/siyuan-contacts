<script lang="ts">
    import type { ContactSummary } from "../../domain/person";
    import PersonPicker from "./PersonPicker.svelte";
    import { translateText } from "../../domain/translation";

    let {
        people = [],
        initialDocId = "",
        title = "选择联系人",
        onSelect,
        onCancel,
        i18n,
    }: {
        people: readonly ContactSummary[];
        initialDocId?: string;
        title?: string;
        onSelect: (person: ContactSummary | null) => void;
        onCancel: () => void;
        i18n?: Readonly<Record<string, string>>;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    // svelte-ignore state_referenced_locally
    let selectedItemId = $state(
        (initialDocId ? people.find((p) => p.docId === initialDocId)?.itemId : "") ?? "",
    );

    const pickerItems = $derived(
        people.map((person) => ({
            id: person.itemId,
            label: person.name,
            hint: [person.group, person.phone || person.email, ...person.tags].filter(Boolean).join(" · ") || undefined,
            docId: person.docId,
            itemId: person.itemId,
            keywords: [person.group, person.phone, person.wechat, person.email, ...person.tags]
                .filter(Boolean)
                .join(" ")
                .toLowerCase(),
        })),
    );

    const selectedPerson = $derived(people.find((p) => p.itemId === selectedItemId) ?? null);
</script>

<div class="lvct-form">
    <div class="lvct-form__item">
        <span>{title}</span>
        <PersonPicker
            items={pickerItems}
            value={selectedItemId}
            placeholder="搜姓名/单位/地区/电话…"
            emptyText="暂无可选联系人"
            searchText="搜姓名/单位/地区/电话或拼音"
            ariaLabel={title}
            onSelect={(id) => (selectedItemId = id)}
        />
    </div>
    <div class="lvct-form__actions">
        <button type="button" class="b3-button b3-button--cancel" onclick={onCancel}>{text("c3_1254_contacts_cancel", "取消")}</button>
        <button type="button" class="b3-button b3-button--primary" disabled={!selectedPerson} onclick={() => onSelect(selectedPerson)}>
            {text("c3_1254_contacts_contactPicker_confirm", "确认选择")}
        </button>
    </div>
</div>
