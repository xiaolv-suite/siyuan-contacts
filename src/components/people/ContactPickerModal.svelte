<script lang="ts">
    import type { ContactSummary } from "../../domain/person";
    import PersonPicker from "./PersonPicker.svelte";

    let {
        people = [],
        initialDocId = "",
        title = "选择联系人",
        onSelect,
        onCancel,
    }: {
        people: readonly ContactSummary[];
        initialDocId?: string;
        title?: string;
        onSelect: (person: ContactSummary | null) => void;
        onCancel: () => void;
    } = $props();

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
            placeholder="输入姓名、分组、电话筛选…"
            emptyText="暂无可选联系人"
            searchText="输入姓名、分组、电话或微信"
            ariaLabel={title}
            onSelect={(id) => (selectedItemId = id)}
        />
    </div>
    <div class="lvct-form__actions">
        <button type="button" class="b3-button b3-button--cancel" onclick={onCancel}>取消</button>
        <button type="button" class="b3-button b3-button--primary" disabled={!selectedPerson} onclick={() => onSelect(selectedPerson)}>
            确认选择
        </button>
    </div>
</div>
