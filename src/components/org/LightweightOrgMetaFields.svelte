<script lang="ts">
    import type { OrgAffiliationKind } from "../../domain/org-membership";

    let {
        kind = $bindable<OrgAffiliationKind>("work"),
        department = $bindable(""),
        title = $bindable(""),
        disabled = false,
        showKind = true,
        compact = false,
        deptPlaceholder = "选填",
        titlePlaceholder = "选填",
    }: {
        kind?: OrgAffiliationKind;
        department?: string;
        title?: string;
        disabled?: boolean;
        showKind?: boolean;
        compact?: boolean;
        deptPlaceholder?: string;
        titlePlaceholder?: string;
    } = $props();
</script>

<div class={compact ? "lvct-org-combo-card__grid" : "lvct-form__grid"}>
    {#if showKind}
        <label class="lvct-form__item">
            <span>分类</span>
            <select class="b3-select fn__block" bind:value={kind} {disabled}>
                <option value="work">工作单位</option>
                <option value="education">学校</option>
                <option value="family">家庭</option>
                <option value="unspecified">其他单位</option>
            </select>
        </label>
    {/if}
    <label class="lvct-form__item">
        <span>部门 / 院系</span>
        <input class="b3-text-field fn__block" type="text" maxlength="80" placeholder={deptPlaceholder} bind:value={department} {disabled} />
    </label>
    <label class="lvct-form__item">
        <span>职务 / 身份</span>
        <input class="b3-text-field fn__block" type="text" maxlength="80" placeholder={titlePlaceholder} bind:value={title} {disabled} />
    </label>
</div>
