<script lang="ts">
    import {
        groupKinshipByRole,
        newKinshipMemberId,
        type KinshipMemberItem,
        type KinshipRole,
    } from "../../domain/kinship.ts";
    import { translateText } from "../../domain/translation";
    import { isImeComposing } from "../../libs/core/lv-ime";
    import { confirmDialog } from "../../libs/confirm-dialog";
    import PersonPicker, { type PickerItem } from "./PersonPicker.svelte";
    import {
        Heart,
        Plus,
        Users,
        Handshake,
        Baby,
        House,
        X,
        Pencil,
        Check,
    } from "@lucide/svelte";

    let {
        personDocId,
        items = [],
        candidates = [],
        onAddMember,
        onRemoveMember,
        onOpenPersonDetail,
        onOpenDoc,
        i18n,
    }: {
        personDocId: string;
        items: KinshipMemberItem[];
        candidates?: readonly PickerItem[];
        onAddMember: (item: KinshipMemberItem) => Promise<unknown>;
        onRemoveMember: (memberId: string) => Promise<unknown>;
        onOpenPersonDetail?: (docId: string) => void;
        onOpenDoc?: (docId: string) => void;
        i18n?: Readonly<Record<string, string>>;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    let adding = $state(false);
    let newRole: KinshipRole = $state("spouse");
    let linkedDocId = $state("");
    let lastLinkedName = $state("");
    let newName = $state("");
    let newLabel = $state("");
    let newBirth = $state("");
    let newNote = $state("");
    let saving = $state(false);
    let removingId: string | null = $state(null);
    let editingNoteId: string | null = $state(null);
    let editRole: KinshipRole = $state("spouse");
    let editName = $state("");
    let editLabel = $state("");
    let editBirth = $state("");
    let editLinkedDocId = $state("");
    let editNoteDraft = $state("");
    let savingNote = $state(false);
    let errorText = $state("");
    let reverseHint = $state<{ name: string; docId: string } | null>(null);

    const grouped = $derived(groupKinshipByRole(items));

    function duplicateHit(name: string, linked: string, excludeId?: string): KinshipMemberItem | undefined {
        const nameKey = name.trim().toLowerCase();
        const linkedKey = linked.trim();
        if (!nameKey && !linkedKey) return undefined;
        return items.find((m) => m.id !== excludeId && (
            (nameKey && m.name.trim().toLowerCase() === nameKey)
            || (linkedKey && m.linkedDocId === linkedKey)
        ));
    }

    const activeDuplicateWarning = $derived.by(() => {
        if (adding) {
            const hit = duplicateHit(newName, linkedDocId);
            if (hit) return text("wc2_kinshipDuplicateWarn", "亲属中已有同名或同一关联联系人「{name}」，请确认不是重复录入。", { name: hit.name });
        }
        if (editingNoteId) {
            const hit = duplicateHit(editName, editLinkedDocId, editingNoteId);
            if (hit) return text("wc2_kinshipDuplicateWarn", "亲属中已有同名或同一关联联系人「{name}」，请确认不是重复录入。", { name: hit.name });
        }
        return "";
    });

    const reverseHintAfterLink = $derived.by(() => {
        if (reverseHint) return reverseHint;
        if ((adding && linkedDocId.trim()) || (editingNoteId && editLinkedDocId.trim())) {
            const linkedName = adding ? newName.trim() : editName.trim();
            const docId = adding ? linkedDocId.trim() : editLinkedDocId.trim();
            return docId ? { name: linkedName || text("wc2_kinshipLinkedPersonFallback", "对方"), docId } : null;
        }
        return null;
    });

    function handlePickCandidate(id: string) {
        linkedDocId = id;
        if (!id) {
            if (newName.trim() === lastLinkedName) newName = "";
            lastLinkedName = "";
            return;
        }
        const picked = candidates.find((c) => c.id === id || c.docId === id);
        if (picked) {
            if (!newName.trim() || newName.trim() === lastLinkedName) {
                newName = picked.label;
            }
            lastLinkedName = picked.label;
        }
    }

    function resetAddForm() {
        adding = false;
        newRole = "spouse";
        linkedDocId = "";
        lastLinkedName = "";
        newLabel = "";
        newName = "";
        newBirth = "";
        newNote = "";
        errorText = "";
    }

    async function handleAdd() {
        if (saving || removingId) return;
        const nameTrimmed = newName.trim();
        if (!nameTrimmed) {
            errorText = text("wc2_kinshipNameRequired", "亲属姓名不能为空");
            return;
        }
        const duplicate = duplicateHit(nameTrimmed, linkedDocId);
        if (duplicate) {
            errorText = text("wc2_kinshipDuplicateWarn", "亲属中已有同名或同一关联联系人「{name}」，请确认不是重复录入。", { name: duplicate.name });
            return;
        }

        saving = true;
        errorText = "";
        try {
            const resolvedLinkedDocId = linkedDocId.trim();
            const member: KinshipMemberItem = {
                id: newKinshipMemberId(),
                personDocId,
                role: newRole,
                name: nameTrimmed,
                ...(resolvedLinkedDocId && resolvedLinkedDocId !== personDocId ? { linkedDocId: resolvedLinkedDocId } : {}),
                ...(newLabel.trim() ? { relationLabel: newLabel.trim() } : {}),
                ...(newBirth.trim() ? { birthYearOrDate: newBirth.trim() } : {}),
                ...(newNote.trim() ? { note: newNote.trim() } : {}),
                createdAt: Date.now(),
            };
            await onAddMember(member);
            reverseHint = resolvedLinkedDocId && resolvedLinkedDocId !== personDocId
                ? { name: nameTrimmed, docId: resolvedLinkedDocId }
                : null;
            resetAddForm();
        } catch (err: unknown) {
            errorText = err instanceof Error ? err.message : String(err);
        } finally {
            saving = false;
        }
    }

    async function handleRemove(memberId: string) {
        if (saving || removingId) return;
        const target = items.find((x: KinshipMemberItem) => x.id === memberId);
        const name = target?.name ? `「${target.name}」` : "该亲属";
        const confirmed = await confirmDialog({
            title: "移除亲属",
            message: `确认从亲属树谱中移除${name}吗？`,
            confirmLabel: "移除",
            cancelLabel: "取消",
            danger: true,
        });
        if (!confirmed) return;
        removingId = memberId;
        errorText = "";
        try {
            await onRemoveMember(memberId);
        } catch (err: unknown) {
            errorText = err instanceof Error ? err.message : String(err);
        } finally {
            removingId = null;
        }
    }

    function startEditNote(m: KinshipMemberItem) {
        if (saving || savingNote || removingId) return;
        editingNoteId = m.id;
        editRole = m.role;
        editName = m.name;
        editLabel = m.relationLabel ?? "";
        editBirth = m.birthYearOrDate ?? "";
        editLinkedDocId = m.linkedDocId ?? "";
        editNoteDraft = m.note ?? "";
        errorText = "";
    }

    function cancelEditNote() {
        editingNoteId = null;
        editRole = "spouse";
        editName = "";
        editLabel = "";
        editBirth = "";
        editLinkedDocId = "";
        editNoteDraft = "";
        errorText = "";
    }

    function linkedNameFor(docId: string): string {
        if (docId === linkedDocId) return lastLinkedName;
        return candidates.find((c) => c.id === docId || c.docId === docId)?.label ?? "";
    }

    async function saveEditNote(m: KinshipMemberItem) {
        if (saving || savingNote || removingId) return;
        const nameTrimmed = editName.trim();
        if (!nameTrimmed) {
            errorText = text("wc2_kinshipNameRequired", "亲属姓名不能为空");
            return;
        }
        const duplicate = duplicateHit(nameTrimmed, editLinkedDocId, m.id);
        if (duplicate) {
            errorText = text("wc2_kinshipDuplicateWarn", "亲属中已有同名或同一关联联系人「{name}」，请确认不是重复录入。", { name: duplicate.name });
            return;
        }
        savingNote = true;
        errorText = "";
        try {
            const nextNote = editNoteDraft.trim();
            const nextLink = editLinkedDocId.trim();
            const resolvedLink = nextLink && nextLink !== m.personDocId ? nextLink : "";
            const updated: KinshipMemberItem = {
                id: m.id,
                personDocId: m.personDocId,
                role: editRole,
                name: nameTrimmed,
                ...(editLabel.trim() ? { relationLabel: editLabel.trim() } : {}),
                ...(resolvedLink ? { linkedDocId: resolvedLink } : {}),
                ...(editBirth.trim() ? { birthYearOrDate: editBirth.trim() } : {}),
                ...(nextNote ? { note: nextNote } : {}),
                createdAt: m.createdAt,
            };
            await onAddMember(updated);
            reverseHint = resolvedLink ? { name: nameTrimmed, docId: resolvedLink } : null;
            cancelEditNote();
        } catch (err: unknown) {
            errorText = err instanceof Error ? err.message : String(err);
        } finally {
            savingNote = false;
        }
    }

    const ROLE_LABELS = $derived<Record<KinshipRole, { title: string; defaultLabel: string }>>({
        parent: { title: text("wc2_kinshipRoleParentTitle", "父母 / 长辈"), defaultLabel: text("wc2_kinshipRoleParentDefault", "父母/长辈") },
        spouse: { title: text("wc2_kinshipRoleSpouseTitle", "配偶 / 伴侣"), defaultLabel: text("wc2_kinshipRoleSpouseDefault", "伴侣/配偶") },
        sibling: { title: text("wc2_kinshipRoleSiblingTitle", "同辈 / 手足"), defaultLabel: text("wc2_kinshipRoleSiblingDefault", "手足") },
        child: { title: text("wc2_kinshipRoleChildTitle", "晚辈 / 子女"), defaultLabel: text("wc2_kinshipRoleChildDefault", "子女/晚辈") },
        relative: { title: text("wc2_kinshipRoleRelativeTitle", "其他亲属"), defaultLabel: text("wc2_kinshipRoleRelativeDefault", "其他亲属") },
    });
</script>

<div class="lvct-kinship-tree" role="region" aria-label="家庭与亲属关系树谱">
    <div class="lvct-kinship-tree__header fn__flex">
        <span class="lvct-kinship-tree__title">
            <Heart size={14} strokeWidth={1.6} class="lvct-icon-inline" style="color: #e11d48;" />
            <b>{text("kinshipTreeTitle", "家庭与亲属树谱")}</b>
            <span class="ft__smaller ft__on-surface">（{items.length} {text("c3_1254_contacts_kinship_countSuffix", "位亲属成员）")}</span>
        </span>
        {#if !adding}
            <button
                type="button"
                class="b3-button b3-button--text b3-button--small lvct-kinship-tree__add-btn"
                onclick={() => { adding = true; errorText = ""; }}
            >
                <Plus size={12} strokeWidth={1.6} class="lvct-icon-inline" /> {text("kinshipAddBtn", "添加亲属")}
            </button>
        {/if}
    </div>

    {#if reverseHintAfterLink}
        <div class="lvct-kinship-tree__reverse-hint ft__smaller" role="status" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 4px 0 8px;">
            <span>{text("wc2_kinshipReverseHint", "亲属关系只记录在当前人物档案；如需在对方档案也显示，请到「{name}」补充反向亲属。", { name: reverseHintAfterLink.name })}</span>
            {#if reverseHint && (onOpenPersonDetail || onOpenDoc)}
                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (onOpenPersonDetail ?? onOpenDoc)?.(reverseHint!.docId)}>
                    {text("wc2_kinshipOpenLinked", "去对方档案补充")}
                </button>
            {/if}
            {#if reverseHint}
                <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => (reverseHint = null)}>{text("close", "关闭")}</button>
            {/if}
        </div>
    {/if}

    {#snippet kinshipCard(m: KinshipMemberItem, fallbackLabel: string, extraClass = "")}
        <div class={`lvct-kinship-tree__card ${extraClass}`.trim()}>
            <span class="lvct-chip lvct-chip--tag font-size-11">{m.relationLabel || fallbackLabel}</span>
            {#if m.linkedDocId && (onOpenPersonDetail || onOpenDoc)}
                <button
                    type="button"
                    class="b3-button b3-button--text lvct-kinship-tree__name"
                    title="点击查看该联系人详情"
                    onclick={() => (onOpenPersonDetail ?? onOpenDoc)?.(m.linkedDocId!)}
                >
                    {m.name} ↗
                </button>
            {:else}
                <b class="lvct-kinship-tree__name">{m.name}</b>
            {/if}
            {#if m.birthYearOrDate}<span class="ft__smaller ft__on-surface">（{m.birthYearOrDate}）</span>{/if}
            {#if editingNoteId === m.id}
                <div class="lvct-kinship-tree__note-editor" style="display: flex; align-items: center; gap: 4px; flex-wrap: wrap; width: 100%; margin-top: 4px;">
                    <select class="b3-select" bind:value={editRole} disabled={savingNote} aria-label={text("wc2_kinshipEditRoleAria", "亲属关系类型")}>
                        <option value="parent">{text("wc2_kinshipRoleParentTitle", "父母 / 长辈")}</option>
                        <option value="spouse">{text("wc2_kinshipRoleSpouseTitle", "配偶 / 伴侣")}</option>
                        <option value="sibling">{text("wc2_kinshipRoleSiblingTitle", "同辈 / 手足")}</option>
                        <option value="child">{text("wc2_kinshipRoleChildTitle", "晚辈 / 子女")}</option>
                        <option value="relative">{text("wc2_kinshipRoleRelativeTitle", "其他亲属")}</option>
                    </select>
                    <input
                        type="text"
                        class="b3-text-field"
                        placeholder={text("wc2_kinshipEditNamePlaceholder", "姓名（必填）")}
                        aria-label={text("wc2_kinshipEditNameAria", "亲属姓名")}
                        bind:value={editName}
                        disabled={savingNote}
                        style="min-width: 110px; max-width: 190px;"
                        onkeydown={(e) => {
                            if (isImeComposing(e)) return;
                            if (e.key === "Enter") { e.preventDefault(); void saveEditNote(m); }
                            else if (e.key === "Escape") { e.preventDefault(); cancelEditNote(); }
                        }}
                    />
                    <input class="b3-text-field" type="text" bind:value={editLabel} disabled={savingNote} placeholder={text("wc2_kinshipEditLabelPlaceholder", "具体称谓（可选）")} aria-label={text("wc2_kinshipEditLabelAria", "具体称谓")} style="min-width: 100px; max-width: 160px;" />
                    <input class="b3-text-field" type="text" bind:value={editBirth} disabled={savingNote} placeholder={text("wc2_kinshipEditBirthPlaceholder", "出生年/生日（可选）")} aria-label={text("wc2_kinshipEditBirthAria", "出生年或生日")} style="min-width: 100px; max-width: 160px;" />
                    <select class="b3-select" bind:value={editLinkedDocId} disabled={savingNote} aria-label={text("wc2_kinshipEditLinkedAria", "关联已有联系人")}>
                        <option value="">{text("wc2_kinshipNotLinked", "不关联已有联系人")}</option>
                        {#each candidates as candidate (candidate.id)}
                            <option value={candidate.docId ?? candidate.id}>{candidate.label}</option>
                        {/each}
                        {#if editLinkedDocId && !candidates.some((candidate) => (candidate.docId ?? candidate.id) === editLinkedDocId)}
                            <option value={editLinkedDocId}>{linkedNameFor(editLinkedDocId) || text("wc2_kinshipCurrentLinked", "当前关联联系人")}</option>
                        {/if}
                    </select>
                    <input class="b3-text-field" type="text" placeholder={text("wc2_kinshipEditNotePlaceholder", "输入备忘/忌口")} aria-label={text("wc2_kinshipEditNoteAria", "亲属备忘或忌口")} bind:value={editNoteDraft} disabled={savingNote} style="min-width: 120px; max-width: 220px;" />
                    {#if activeDuplicateWarning}<p class="ft__smaller lvct-text-danger" role="alert" style="margin: 0; flex-basis: 100%;">{activeDuplicateWarning}</p>{/if}
                    <button
                        type="button"
                        class="b3-button b3-button--text b3-button--small"
                        disabled={savingNote}
                        onclick={() => void saveEditNote(m)}
                        title={text("wc2_kinshipSaveEdit", "保存修改")}
                        aria-label={text("wc2_kinshipSaveEditAria", "保存 {name} 修改", { name: m.name })}
                    >
                        <Check size={12} strokeWidth={1.8} />
                    </button>
                    <button
                        type="button"
                        class="b3-button b3-button--text b3-button--small"
                        disabled={savingNote}
                        onclick={cancelEditNote}
                        title={text("wc2_kinshipCancelEdit", "取消编辑")}
                        aria-label={text("wc2_kinshipCancelEditAria", "取消编辑亲属")}
                    >
                        <X size={12} strokeWidth={1.6} />
                    </button>
                </div>
            {:else}
                {#if m.note}<span class="lvct-kinship-tree__note" title={m.note}>· {m.note}</span>{/if}
                <button
                    type="button"
                    class="lvct-kinship-tree__edit b3-button b3-button--text b3-button--small"
                    disabled={saving || savingNote || removingId === m.id}
                    onclick={() => startEditNote(m)}
                    title={text("wc2_kinshipEditEntry", "编辑亲属条目")}
                    aria-label={text("wc2_kinshipEditEntryAria", "编辑 {name} 条目", { name: m.name })}
                >
                    <Pencil size={11} strokeWidth={1.6} />
                </button>
            {/if}
            <button
                type="button"
                class="lvct-kinship-tree__remove"
                disabled={saving || removingId === m.id}
                onclick={() => void handleRemove(m.id)}
                title="移除亲属"
                aria-label={`移除亲属 ${m.name}`}
            >
                <X size={11} strokeWidth={1.6} />
            </button>
        </div>
    {/snippet}

    <!-- 亲属层级卡片展示 -->
    <div class="lvct-kinship-tree__groups">
        <!-- 1. 长辈 -->
        {#if grouped.parent.length > 0}
            <div class="lvct-kinship-tree__group">
                <span class="lvct-kinship-tree__group-label">
                    <Users size={13} strokeWidth={1.6} class="lvct-icon-inline" />
                    <span>{ROLE_LABELS.parent.title}</span>
                </span>
                <div class="lvct-kinship-tree__cards">
                    {#each grouped.parent as m (m.id)}
                        {@render kinshipCard(m, "长辈")}
                    {/each}
                </div>
            </div>
        {/if}

        <!-- 2. 配偶伴侣 -->
        {#if grouped.spouse.length > 0}
            <div class="lvct-kinship-tree__group">
                <span class="lvct-kinship-tree__group-label">
                    <Heart size={13} strokeWidth={1.6} class="lvct-icon-inline" style="color: var(--lvct-group-family, #e11d48);" />
                    <span>{ROLE_LABELS.spouse.title}</span>
                </span>
                <div class="lvct-kinship-tree__cards">
                    {#each grouped.spouse as m (m.id)}
                        {@render kinshipCard(m, "配偶", "lvct-kinship-tree__card--spouse")}
                    {/each}
                </div>
            </div>
        {/if}

        <!-- 3. 同辈 -->
        {#if grouped.sibling.length > 0}
            <div class="lvct-kinship-tree__group">
                <span class="lvct-kinship-tree__group-label">
                    <Handshake size={13} strokeWidth={1.6} class="lvct-icon-inline" />
                    <span>{ROLE_LABELS.sibling.title}</span>
                </span>
                <div class="lvct-kinship-tree__cards">
                    {#each grouped.sibling as m (m.id)}
                        {@render kinshipCard(m, "手足")}
                    {/each}
                </div>
            </div>
        {/if}

        <!-- 4. 子女晚辈 -->
        {#if grouped.child.length > 0}
            <div class="lvct-kinship-tree__group">
                <span class="lvct-kinship-tree__group-label">
                    <Baby size={13} strokeWidth={1.6} class="lvct-icon-inline" style="color: var(--lv-data-amber, #d97706);" />
                    <span>{ROLE_LABELS.child.title}</span>
                </span>
                <div class="lvct-kinship-tree__cards">
                    {#each grouped.child as m (m.id)}
                        {@render kinshipCard(m, "子女", "lvct-kinship-tree__card--child")}
                    {/each}
                </div>
            </div>
        {/if}

        <!-- 5. 其他亲属 -->
        {#if grouped.relative.length > 0}
            <div class="lvct-kinship-tree__group">
                <span class="lvct-kinship-tree__group-label">
                    <House size={13} strokeWidth={1.6} class="lvct-icon-inline" />
                    <span>{ROLE_LABELS.relative.title}</span>
                </span>
                <div class="lvct-kinship-tree__cards">
                    {#each grouped.relative as m (m.id)}
                        {@render kinshipCard(m, "亲属")}
                    {/each}
                </div>
            </div>
        {/if}

        {#if items.length === 0 && !adding}
            <div class="lvct-kinship-tree__empty ft__smaller ft__on-surface">
                {text("c3_1254_contacts_kinship_empty", "暂未登记家庭与亲属。可点击上方「添加亲属」记录配偶、子女、父母等重要家属信息。")}
            </div>
        {/if}
    </div>

    <!-- 录入表单 -->
    {#if adding}
        <div class="lvct-kinship-tree__form fn__flex" style="flex-wrap: wrap; gap: 6px; margin-top: 8px; align-items: center;">
            {#if candidates.length > 0}
                <div style="flex: 1 1 220px; min-width: 180px;">
                    <PersonPicker
                        items={candidates}
                        value={linkedDocId}
                        placeholder="关联已有联系人（可选，留空可手填）"
                        searchText="搜索姓名/单位/地区/电话或拼音"
                        ariaLabel="关联已有联系人"
                        clearable={true}
                        disabled={saving}
                        {i18n}
                        onSelect={handlePickCandidate}
                    />
                </div>
            {/if}
            <select class="b3-select" bind:value={newRole} disabled={saving} style="flex: 1 1 110px; min-width: 100px;" aria-label={text("wc2_kinshipNewRoleAria", "亲属关系类型")}>
                <option value="parent">{ROLE_LABELS.parent.title}</option>
                <option value="spouse">{ROLE_LABELS.spouse.title}</option>
                <option value="sibling">{ROLE_LABELS.sibling.title}</option>
                <option value="child">{ROLE_LABELS.child.title}</option>
                <option value="relative">{ROLE_LABELS.relative.title}</option>
            </select>
            <input
                type="text"
                class="b3-text-field"
                placeholder={text("wc2_kinshipNewLabelPlaceholder", "具体称谓（可选）")}
                bind:value={newLabel}
                disabled={saving}
                style="flex: 1 1 130px; min-width: 100px;"
            />
            <input
                type="text"
                class="b3-text-field"
                placeholder="姓名 *（可直接手填未建档亲属）"
                bind:value={newName}
                disabled={saving}
                style="flex: 1 1 120px; min-width: 96px;"
            />
            <input
                type="text"
                class="b3-text-field"
                placeholder="出生年/生日（可选）"
                bind:value={newBirth}
                disabled={saving}
                style="flex: 1 1 120px; min-width: 100px;"
            />
            <input
                type="text"
                class="b3-text-field"
                placeholder="备忘/忌口（可选）"
                bind:value={newNote}
                disabled={saving}
                style="flex: 2 1 140px; min-width: 110px;"
            />
            {#if linkedDocId}
                <span class="ft__smaller ft__on-surface">{text("wc2_kinshipLinkedHint", "已关联已有联系人（保存后点击姓名可直达详情）")}</span>
            {/if}
            {#if activeDuplicateWarning}
                <p class="ft__smaller lvct-text-danger" role="alert" style="margin: 0; flex-basis: 100%;">{activeDuplicateWarning}</p>
            {/if}
            <div style="display: flex; gap: 6px; margin-left: auto;">
                <button
                    type="button"
                    class="b3-button b3-button--outline"
                    disabled={saving}
                    onclick={handleAdd}
                >
                    {saving ? "保存中…" : "保存"}
                </button>
                <button
                    type="button"
                    class="b3-button b3-button--cancel"
                    disabled={saving}
                    onclick={resetAddForm}
                >
                    {text("c3_1254_contacts_cancel", "取消")}
                </button>
            </div>
        </div>
    {/if}

    {#if errorText}
        <div class="ft__smaller lvct-text-danger" role="alert" style="margin-top: 4px;">{errorText}</div>
    {/if}
</div>
