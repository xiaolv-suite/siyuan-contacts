<script lang="ts">
    import type { OrgAffiliationKind } from "../../domain/org-membership";
    import { translateText } from "../../domain/translation";

    let {
        kind = $bindable<OrgAffiliationKind>("work"),
        department = $bindable(""),
        title = $bindable(""),
        disabled = false,
        showKind = true,
        compact = false,
        deptPlaceholder = "选填",
        titlePlaceholder = "选填",
        i18n,
    }: {
        kind?: OrgAffiliationKind;
        department?: string;
        title?: string;
        disabled?: boolean;
        showKind?: boolean;
        compact?: boolean;
        deptPlaceholder?: string;
        titlePlaceholder?: string;
        i18n?: Readonly<Record<string, string>>;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));
</script>

<div class={compact ? "lvct-org-combo-card__grid" : "lvct-form__grid"}>
    {#if showKind}
        <label class="lvct-form__item">
            <span>{text("c3_1254_contacts_org_068", "分类")}</span>
            <select class="b3-select fn__block" bind:value={kind} {disabled}>
                <option value="work">{text("orgAffiliationWork", "工作单位")}</option>
                <option value="education">{text("orgAffiliationEducation", "学校")}</option>
                <option value="family">{text("c3_personDetailFamily", "家庭")}</option>
                <option value="unspecified">{text("c3_1254_contacts_org_069", "其他单位")}</option>
            </select>
        </label>
    {/if}
    <label class="lvct-form__item">
        <span>{text("c3_1254_contacts_org_070", "部门 / 院系")}</span>
        <input class="b3-text-field fn__block" type="text" maxlength="80" placeholder={deptPlaceholder} bind:value={department} {disabled} />
    </label>
    <label class="lvct-form__item">
        <span>{text("c3_1254_contacts_org_071", "职务 / 身份")}</span>
        <input class="b3-text-field fn__block" type="text" maxlength="80" placeholder={titlePlaceholder} bind:value={title} {disabled} />
    </label>
</div>
