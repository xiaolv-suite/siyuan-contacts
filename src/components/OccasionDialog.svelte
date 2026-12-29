<script lang="ts">
    /** E-30 群体活动与场合实体向导对话框。 */
    import { onDestroy, onMount, tick } from "svelte";
    import { isImeComposing } from "../libs/core/lv-ime";
    import { toLocalDateKey } from "../domain/interactions";
    import { translateText } from "../domain/translation";
    import { requestErrorMessage } from "../shared/error-presenter";
    import type { ContactSummary } from "../domain/person";
    import type { OccasionAttendee, OccasionEntity, OccasionType } from "../domain/occasion-cluster";
    import type { CreateOccasionInput } from "../services/occasions";
    import type { DocumentSearchHit } from "../api/blocks";
    import {
        attendeeDisambiguation,
        attendeeSubtitle,
        buildAttendeeGroupFacets,
        buildAttendeeNameCounts,
        canShowQuickCreateAttendee,
        clearAttendeesFromPeople,
        filterAttendeeCandidates,
        filterPeopleByAttendeeGroup,
        hasExactAttendeeName,
        normalizeManualDocId,
        parseAttendeeBatch,
        pickRecentOccasionAttendees,
        selectAttendeesFromPeople,
        type AttendeeGroupFacet,
    } from "../domain/occasion-attendees";
    import { Plus, X, Users, Search, FileText, UserPlus, RotateCcw } from "@lucide/svelte";

    const COMMON_GROUPS = ["同事", "朋友", "客户", "家人", "同学", "邻居"] as const;

    let {
        i18n,
        people = [],
        initialDocId = "",
        initialOccasion = null,
        recentDocIds = [],
        onCreateContact,
        onSearchDocuments,
        onListOccasions,
        onSave,
        onClose,
    }: {
        i18n?: Readonly<Record<string, string>>;
        people?: readonly ContactSummary[];
        initialDocId?: string;
        /** 传入已有活动实体时进入编辑模式：预填字段并保留参与者角色。 */
        initialOccasion?: OccasionEntity | null;
        /** 最近有过互动的人物 docId，用于「最近联系」快筛。 */
        recentDocIds?: readonly string[];
        onCreateContact?: (name: string, options?: {
            group?: string;
            org?: string;
            phone?: string;
            allowSameName?: boolean;
        }) => Promise<ContactSummary>;
        onSearchDocuments?: (keyword: string) => Promise<DocumentSearchHit[]>;
        /** 活动历史；用于「复用上次同类活动」胶囊。 */
        onListOccasions?: () => Promise<OccasionEntity[]>;
        onSave: (input: CreateOccasionInput) => Promise<void>;
        onClose: () => void;
    } = $props();

    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    // svelte-ignore state_referenced_locally — 仅在对话框实例创建时取初值
    let title = $state(initialOccasion?.title ?? "");
    // svelte-ignore state_referenced_locally
    let type = $state<OccasionType>(initialOccasion?.type ?? "meeting");
    // svelte-ignore state_referenced_locally
    let date = $state(initialOccasion?.date ?? toLocalDateKey(new Date()));
    // svelte-ignore state_referenced_locally
    let endDate = $state(initialOccasion?.endDate ?? "");
    // svelte-ignore state_referenced_locally
    let place = $state(initialOccasion?.place ?? "");
    // svelte-ignore state_referenced_locally — 仅在对话框实例创建时取初值
    const initialDocSeed = normalizeManualDocId(initialDocId) || initialDocId.trim();
    // svelte-ignore state_referenced_locally
    let sourceDocId = $state((initialOccasion?.sourceDocId ?? "").trim() || initialDocSeed);
    let syncDocumentBlock = $state(true);
    // svelte-ignore state_referenced_locally
    let note = $state(initialOccasion?.note ?? "");
    let deriveInteractions = $state(true);

    // svelte-ignore state_referenced_locally
    let selectedAttendees = $state<OccasionAttendee[]>(initialOccasion ? initialOccasion.attendees.map((attendee) => ({ ...attendee })) : []);
    let attendeeSearch = $state("");
    let activeGroup = $state<string>("all");
    let onlySelected = $state(false);
    let attendeeInputEl: HTMLInputElement | undefined = $state();
    let creatingAttendee = $state(false);
    let submitting = $state(false);
    let errorText = $state("");
    let attendeeError = $state("");

    let newPanelOpen = $state(false);
    let newName = $state("");
    let newGroup = $state("同事");
    let newOrg = $state("");
    let newPhone = $state("");
    let newHint = $state("");
    let newError = $state("");
    let newNameEl: HTMLInputElement | undefined = $state();

    let batchPanelOpen = $state(false);
    let batchText = $state("");
    let batchGroup = $state("同事");
    let batchError = $state("");
    let batchTextEl: HTMLTextAreaElement | undefined = $state();
    let batchListsEl: HTMLDivElement | undefined = $state();

    let recentOccasions = $state<OccasionEntity[]>([]);

    // 文档搜索
    let docSearch = $state(initialDocSeed);
    let docResults = $state<DocumentSearchHit[]>([]);
    let docPickerOpen = $state(false);
    let docPickerEl: HTMLDivElement | undefined = $state();
    let docSearching = $state(false);
    let docSearchError = $state("");
    let docSelectedTitle = $state("");
    let docSelectedPath = $state("");
    let docSearchTimer: ReturnType<typeof setTimeout> | null = null;
    let docSearchSeq = 0;

    const nameCounts = $derived(buildAttendeeNameCounts(people));
    const groupFacets = $derived(buildAttendeeGroupFacets(people, recentDocIds ?? []));
    const groupOptions = $derived.by(() => {
        const names = groupFacets.filter((facet) => facet.kind === "group").map((facet) => facet.name);
        return Array.from(new Set([...COMMON_GROUPS, ...names]));
    });
    const activeGroupPeople = $derived(filterPeopleByAttendeeGroup(people, activeGroup, recentDocIds ?? []));
    const matchingPeople = $derived(filterAttendeeCandidates(activeGroupPeople, attendeeSearch));
    const selectedDocIds = $derived(new Set(selectedAttendees.map((attendee) => attendee.personDocId)));
    const visiblePeople = $derived(onlySelected
        ? matchingPeople.filter((person) => selectedDocIds.has(person.docId))
        : matchingPeople);
    const recentCandidate = $derived(pickRecentOccasionAttendees(recentOccasions, people, type));
    const batchResult = $derived(parseAttendeeBatch(batchText, people));
    const canQuickCreate = $derived(
        canShowQuickCreateAttendee(attendeeSearch, people, Boolean(onCreateContact)),
    );
    const canBulkCreate = $derived(Boolean(onCreateContact));
    const selectedCount = $derived(selectedAttendees.length);

    const activeGroupLabel = $derived.by(() => {
        if (activeGroup === "all") return text("occGroupAll", "全部");
        if (activeGroup === "recent") return text("occGroupRecent", "最近联系");
        if (activeGroup.startsWith("group:")) return activeGroup.slice("group:".length);
        return activeGroup;
    });

    onMount(() => {
        const load = onListOccasions;
        if (!load) return;
        let alive = true;
        void load()
            .then((list) => {
                if (alive && Array.isArray(list)) recentOccasions = list;
            })
            .catch(() => undefined);
        return () => { alive = false; };
    });

    // 外部 pointerdown / focusin 关闭文档候选；选人网格常驻，不靠弹层开合。
    $effect(() => {
        const handleOutside = (event: PointerEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (docPickerOpen && docPickerEl && !docPickerEl.contains(target)) {
                docPickerOpen = false;
            }
        };
        const handleFocusIn = (event: FocusEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (docPickerOpen && docPickerEl && !docPickerEl.contains(target)) {
                docPickerOpen = false;
            }
        };
        document.addEventListener("pointerdown", handleOutside, true);
        document.addEventListener("focusin", handleFocusIn, true);
        return () => {
            document.removeEventListener("pointerdown", handleOutside, true);
            document.removeEventListener("focusin", handleFocusIn, true);
        };
    });

    function isAttendeeSelected(docId: string): boolean {
        return selectedDocIds.has(docId);
    }

    function personByDocId(docId: string): ContactSummary | undefined {
        return people.find((person) => person.docId === docId);
    }

    function selectedChipLabel(attendee: OccasionAttendee): string {
        const person = personByDocId(attendee.personDocId);
        if (!person) return attendee.name;
        const hint = attendeeDisambiguation(person, nameCounts);
        return hint ? `${person.name} · ${hint}` : person.name;
    }

    function groupFacetLabel(facet: AttendeeGroupFacet): string {
        if (facet.kind === "all") return text("occGroupAll", "全部");
        if (facet.kind === "recent") return text("occGroupRecent", "最近联系");
        return facet.name;
    }

    function addAttendee(person: ContactSummary) {
        if (submitting || selectedDocIds.has(person.docId)) return;
        selectedAttendees = [...selectedAttendees, { personDocId: person.docId, name: person.name, role: "guest" }];
        attendeeError = "";
    }

    function toggleAttendee(person: ContactSummary) {
        if (submitting) return;
        if (isAttendeeSelected(person.docId)) removeAttendee(person.docId);
        else addAttendee(person);
    }

    function toggleAttendeeRole(docId: string) {
        if (submitting) return;
        selectedAttendees = selectedAttendees.map((attendee) =>
            attendee.personDocId === docId
                ? { ...attendee, role: attendee.role === "host" ? "guest" : "host" }
                : attendee,
        );
    }

    function removeAttendee(docId: string) {
        if (submitting) return;
        selectedAttendees = selectedAttendees.filter((attendee) => attendee.personDocId !== docId);
        attendeeError = "";
    }

    function clearSelectedAttendees() {
        if (submitting) return;
        selectedAttendees = [];
        attendeeError = "";
    }

    function selectCurrentAttendees() {
        if (submitting) return;
        selectedAttendees = selectAttendeesFromPeople(selectedAttendees, visiblePeople);
    }

    function clearCurrentAttendees() {
        if (submitting) return;
        selectedAttendees = clearAttendeesFromPeople(selectedAttendees, visiblePeople);
    }

    function preferredGroup(): string {
        const facet = groupFacets.find((item) => item.key === activeGroup);
        return facet?.kind === "group" ? facet.name : "同事";
    }

    function openNewPanel(prefill?: string) {
        if (!onCreateContact || submitting) return;
        const query = String(prefill ?? attendeeSearch).trim();
        const exact = hasExactAttendeeName(people, query);
        newName = query && !exact ? query : "";
        newGroup = preferredGroup();
        newOrg = "";
        newPhone = "";
        newHint = exact
            ? text("occNewSameNameHint", "名册中已有同名联系人；可填写手机号或单位帮助区分。")
            : text("occNewHint", "保存后会立即出现在候选网格，并自动加入本次活动。");
        newError = "";
        newPanelOpen = true;
        batchPanelOpen = false;
        void tick().then(() => newNameEl?.focus());
    }

    function closeNewPanel() {
        newPanelOpen = false;
        newError = "";
    }

    async function createNewContact() {
        const create = onCreateContact;
        if (!create || creatingAttendee || submitting) return;
        const name = newName.trim();
        if (!name) {
            newError = text("occNewNameRequired", "请先填写姓名。");
            newNameEl?.focus();
            return;
        }
        const exact = hasExactAttendeeName(people, name);
        const allowSameName = exact && Boolean(newOrg.trim() || newPhone.trim());
        if (exact && !allowSameName) {
            newError = text("occNewSameNameBlocked", "名册中已有同名联系人，请填写手机号或单位后再建档。");
            return;
        }
        creatingAttendee = true;
        newError = "";
        try {
            const created = await create(name, {
                group: newGroup.trim() || "同事",
                org: newOrg.trim(),
                phone: newPhone.trim(),
                allowSameName,
            });
            addAttendee(created);
            newPanelOpen = false;
            attendeeSearch = "";
            activeGroup = "all";
            onlySelected = false;
            await tick();
            attendeeInputEl?.focus();
        } catch (error) {
            newError = requestErrorMessage(error);
        } finally {
            creatingAttendee = false;
        }
    }

    async function handleQuickCreateAttendee() {
        openNewPanel(attendeeSearch);
    }

    function openBatchPanel() {
        if (submitting) return;
        batchText = "";
        batchGroup = preferredGroup();
        batchError = "";
        batchPanelOpen = true;
        newPanelOpen = false;
        void tick().then(() => batchTextEl?.focus());
    }

    function closeBatchPanel() {
        batchPanelOpen = false;
        batchError = "";
    }

    async function applyBatch() {
        if (creatingAttendee || submitting) return;
        const checks = Array.from(
            batchListsEl?.querySelectorAll<HTMLInputElement>('input[data-batch-kind]:checked') ?? [],
        );
        if (checks.length === 0) {
            batchError = text("occBatchNothing", "先粘贴名单并勾选至少一个人。");
            return;
        }
        const needsCreate = checks.some((check) => check.dataset.batchKind === "new");
        if (needsCreate && !onCreateContact) {
            batchError = text("occBatchCreateUnavailable", "当前无法新建联系人，只能加入已在名册的人。");
            return;
        }
        const create = onCreateContact;
        creatingAttendee = true;
        batchError = "";
        let next = selectedAttendees.slice();
        try {
            const matchIds = new Set(checks
                .filter((check) => check.dataset.batchKind === "match")
                .map((check) => check.dataset.docId ?? "")
                .filter(Boolean));
            if (matchIds.size > 0) {
                next = selectAttendeesFromPeople(next, people.filter((person) => matchIds.has(person.docId)));
            }
            for (const check of checks) {
                if (check.dataset.batchKind !== "new" || !create) continue;
                const name = (check.dataset.name ?? "").trim();
                if (!name) continue;
                const created = await create(name, { group: batchGroup.trim() || "同事" });
                next = selectAttendeesFromPeople(next, [created]);
            }
            selectedAttendees = next;
            batchPanelOpen = false;
            batchText = "";
            attendeeSearch = "";
            activeGroup = "all";
            onlySelected = false;
            await tick();
            attendeeInputEl?.focus();
        } catch (error) {
            selectedAttendees = next;
            batchError = requestErrorMessage(error);
        } finally {
            creatingAttendee = false;
        }
    }

    function reuseLastOccasion() {
        if (!recentCandidate || submitting) return;
        selectedAttendees = selectAttendeesFromPeople([], recentCandidate.attendees);
        attendeeSearch = "";
        activeGroup = "all";
        onlySelected = false;
        void tick().then(() => attendeeInputEl?.focus());
    }

    function handleDocInput(event?: Event) {
        const target = event?.currentTarget;
        if (target instanceof HTMLInputElement) docSearch = target.value;
        const query = docSearch.trim();
        const seq = ++docSearchSeq;
        docSearching = false;
        docSearchError = "";
        docPickerOpen = true;
        docSelectedTitle = "";
        docSelectedPath = "";
        if (docSearchTimer) {
            clearTimeout(docSearchTimer);
            docSearchTimer = null;
        }
        const manualId = normalizeManualDocId(query);
        if (manualId) {
            sourceDocId = manualId;
            docSearch = manualId;
            docResults = [];
            docPickerOpen = false;
            return;
        }
        sourceDocId = "";
        docResults = [];
        const searchDocs = onSearchDocuments;
        if (!query || !searchDocs) return;
        docSearching = true;
        docSearchTimer = setTimeout(async () => {
            docSearchTimer = null;
            docSearching = true;
            try {
                if (seq !== docSearchSeq || normalizeManualDocId(docSearch)) return;
                const hits = await searchDocs(query);
                if (seq !== docSearchSeq) return;
                docResults = Array.isArray(hits) ? hits : [];
                docPickerOpen = true;
            } catch {
                if (seq === docSearchSeq) {
                    docResults = [];
                    docPickerOpen = false;
                    docSearchError = text("occDocSearchFailed", "搜索失败，可重试或直接粘贴文档 ID");
                }
            } finally {
                if (seq === docSearchSeq) docSearching = false;
            }
        }, 220);
    }

    function handleDocSelect(hit: DocumentSearchHit) {
        docSearchSeq += 1;
        docSearching = false;
        docSearchError = "";
        sourceDocId = hit.id;
        docSearch = hit.content || hit.id;
        docSelectedTitle = hit.content || hit.id;
        docSelectedPath = hit.hpath || "";
        docResults = [];
        docPickerOpen = false;
    }

    function clearSelectedDoc() {
        docSearchSeq += 1;
        docSearching = false;
        docSearchError = "";
        sourceDocId = "";
        docSearch = "";
        docSelectedTitle = "";
        docSelectedPath = "";
        docResults = [];
        docPickerOpen = false;
    }

    onDestroy(() => {
        docSearchSeq += 1;
        if (docSearchTimer) clearTimeout(docSearchTimer);
    });

    async function handleSave() {
        if (submitting) return;
        if (!title.trim()) {
            errorText = text("occErrNoTitle", "请填写活动标题");
            return;
        }
        if (selectedAttendees.length === 0) {
            errorText = text("occErrNoAttendees", "请至少选择 1 位参与联系人");
            return;
        }
        submitting = true;
        errorText = "";
        try {
            await onSave({
                title: title.trim(),
                type,
                date,
                endDate: endDate.trim() || undefined,
                place: place.trim() || undefined,
                attendees: selectedAttendees,
                note: note.trim() || undefined,
                deriveInteractions,
                sourceDocId: sourceDocId.trim() || undefined,
                syncDocumentBlock: Boolean(sourceDocId.trim()) && syncDocumentBlock,
            });
            onClose();
        } catch (error) {
            errorText = requestErrorMessage(error);
        } finally {
            submitting = false;
        }
    }

    function handleKeydown(event: KeyboardEvent) {
        if (isImeComposing(event)) return;
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
            event.preventDefault();
            void handleSave();
        }
    }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="lvct-occ-dialog" onkeydown={handleKeydown}>
    <header class="lvct-occ-dialog__head">
        <h3 id="lvct-occ-title" class="lvct-occ-dialog__title">{initialOccasion ? text("wb1_occEditTitle", "编辑活动记录") : text("occDialogTitle", "记录群体活动与场合")}</h3>
        <p class="lvct-occ-dialog__desc">{text("occDialogDesc", "统一记录多人参加的会议、聚餐、婚礼等活动；保存后自动为每位参与者生成互动时间线并标记同场同行。")}</p>
    </header>

    <div class="lvct-occ-dialog__body">
        <div class="lvct-occ-dialog__row">
            <label for="lvct-occ-input-title" class="lvct-occ-dialog__label">{text("occFieldTitle", "活动标题 *")}</label>
            <input
                id="lvct-occ-input-title"
                class="b3-text-field fn__flex-1"
                type="text"
                placeholder={text("occTitlePlaceholder", "如：项目季度评审会、晓明婚礼、周五部门聚餐")}
                bind:value={title}
                disabled={submitting}
            />
        </div>

        <div class="lvct-occ-dialog__grid">
            <div class="lvct-occ-dialog__row">
                <label for="lvct-occ-select-type" class="lvct-occ-dialog__label">{text("occFieldType", "活动类型")}</label>
                <select id="lvct-occ-select-type" class="b3-select fn__block" bind:value={type} disabled={submitting}>
                    <option value="meeting">{text("occTypeMeeting", "工作会议")}</option>
                    <option value="meal">{text("occTypeMeal", "聚餐吃饭")}</option>
                    <option value="wedding">{text("occTypeWedding", "婚礼庆典")}</option>
                    <option value="party">{text("occTypeParty", "聚会活动")}</option>
                    <option value="trip">{text("occTypeTrip", "同行出行")}</option>
                    <option value="conference">{text("occTypeConference", "行业论坛")}</option>
                    <option value="other">{text("occTypeOther", "其他活动")}</option>
                </select>
            </div>
            <div class="lvct-occ-dialog__row">
                <label for="lvct-occ-input-date" class="lvct-occ-dialog__label">{text("occFieldDate", "发生日期 *")}</label>
                <input
                    id="lvct-occ-input-date"
                    class="b3-text-field fn__block"
                    type="date"
                    bind:value={date}
                    disabled={submitting}
                />
            </div>
        </div>

        <div class="lvct-occ-dialog__row">
            <label for="lvct-occ-input-end-date" class="lvct-occ-dialog__label">{text("wb1_occFieldEndDate", "结束日期（可选）")}</label>
            <input
                id="lvct-occ-input-end-date"
                class="b3-text-field fn__flex-1"
                type="date"
                min={date || undefined}
                bind:value={endDate}
                disabled={submitting}
            />
        </div>

        <div class="lvct-occ-dialog__row">
            <label for="lvct-occ-input-place" class="lvct-occ-dialog__label">{text("occFieldPlace", "活动地点")}</label>
            <input
                id="lvct-occ-input-place"
                class="b3-text-field fn__flex-1"
                type="text"
                placeholder={text("occPlacePlaceholder", "如：公司 3 号会议室、西贝餐厅")}
                bind:value={place}
                disabled={submitting}
            />
        </div>

        <section class="lvct-occ-dialog__section" aria-labelledby="lvct-occ-attendee-label">
            <div class="lvct-occ-dialog__panel-head">
                <div class="lvct-occ-dialog__panel-title" id="lvct-occ-attendee-label">
                    <Users size={14} strokeWidth={1.7} class="ft__primary" />
                    <span>{text("occFieldAttendees", "参与联系人 *")}（{selectedCount} {text("c3_1252_contacts_0121", "人）")}</span>
                </div>
                <span class="lvct-occ-dialog__panel-note">{text("occAttendeeHint", "可多选 · 分组快筛")}</span>
            </div>

            <div class="lvct-occ-dialog__selected">
                <div class="lvct-occ-dialog__selected-head">
                    <div class="lvct-occ-dialog__selected-title">
                        <strong>{text("occSelectedCount", "已选 {n} 人", { n: selectedCount })}</strong>
                        <span>{text("occSelectedHint", "将加入本次活动")}</span>
                    </div>
                    <div class="lvct-occ-dialog__selected-actions">
                        <button
                            type="button"
                            class="lvct-occ-dialog__ghost-btn"
                            class:is-active={onlySelected}
                            aria-pressed={onlySelected}
                            onclick={() => { onlySelected = !onlySelected; }}
                            disabled={submitting}
                        >{onlySelected ? text("occShowAll", "查看全部") : text("occOnlySelected", "只看已选")}</button>
                        <button
                            type="button"
                            class="lvct-occ-dialog__ghost-btn lvct-occ-dialog__ghost-btn--danger"
                            onclick={clearSelectedAttendees}
                            disabled={submitting || selectedCount === 0}
                        >{text("occClearSelected", "清空")}</button>
                    </div>
                </div>
                <div class="lvct-occ-dialog__chips" aria-live="polite">
                    {#each selectedAttendees as attendee (attendee.personDocId)}
                        <span class="lvct-occ-dialog__chip">
                            <span class="lvct-occ-dialog__chip-dot" aria-hidden="true"></span>
                            <span>{selectedChipLabel(attendee)}</span>
                            <button
                                type="button"
                                class="lvct-occ-dialog__chip-role"
                                class:is-host={attendee.role === "host"}
                                style={attendee.role === "host"
                                    ? "min-height:44px;min-width:44px;padding:1px 8px;border:1px solid var(--lvct-accent);border-radius:var(--lv-r-pill,9999px);background:var(--lvct-accent-soft);color:var(--lvct-accent-text);font-size:12px;font-weight:600;cursor:pointer;"
                                    : "min-height:44px;min-width:44px;padding:1px 8px;border:1px solid var(--lvct-border-subtle);border-radius:var(--lv-r-pill,9999px);background:transparent;color:var(--lvct-text-2);font-size:12px;cursor:pointer;"}
                                aria-label={text("wb1_occToggleRoleAria", "切换参与人角色")}
                                title={text("wb1_occToggleRoleTip", "点击切换主客 / 受邀角色")}
                                onclick={() => toggleAttendeeRole(attendee.personDocId)}
                                disabled={submitting}
                            >{attendee.role === "host" ? text("occRoleHost", "主客") : text("wb1_occRoleGuest", "受邀")}</button>
                            <button
                                type="button"
                                class="lvct-occ-dialog__chip-remove"
                                aria-label={text("occRemoveAttendee", "移除参与人")}
                                title={text("occRemoveAttendee", "移除参与人")}
                                onclick={() => removeAttendee(attendee.personDocId)}
                                disabled={submitting}
                            ><X size={11} strokeWidth={1.7} /></button>
                        </span>
                    {:else}
                        <span class="lvct-occ-dialog__chips-empty">{text("occSelectedEmpty", "还没有选择，点击下方卡片加入活动")}</span>
                    {/each}
                </div>
            </div>

            <div class="lvct-occ-dialog__quick-row">
                {#if recentCandidate}
                    <button
                        type="button"
                        class="lvct-occ-dialog__reuse"
                        onclick={reuseLastOccasion}
                        disabled={submitting}
                        title={text("occReuseLastTitle", "带入上次「{title}」的 {n} 人", { title: recentCandidate.occasion.title, n: recentCandidate.attendees.length })}
                    >
                        <RotateCcw size={13} strokeWidth={1.7} />
                        <span>{text("occReuseLast", "复用上次：{title}", { title: recentCandidate.occasion.title })}</span>
                        <b>{text("occReuseCount", "{n} 人", { n: recentCandidate.attendees.length })}</b>
                    </button>
                {/if}
                {#if onCreateContact}
                    <button type="button" class="lvct-occ-dialog__link-btn" onclick={openBatchPanel} disabled={submitting}>
                        {text("occBatchPaste", "批量粘贴名单")}
                    </button>
                {/if}
            </div>

            <div class="lvct-occ-dialog__toolbar">
                <div class="lvct-occ-dialog__search">
                    <Search size={14} strokeWidth={1.8} aria-hidden="true" />
                    <input
                        bind:this={attendeeInputEl}
                        class="b3-text-field lvct-occ-dialog__search-input"
                        type="search"
                        placeholder={text("occAttendeeSearchPlaceholder", "搜索姓名、拼音首字母、单位或分组")}
                        bind:value={attendeeSearch}
                        oninput={() => { attendeeError = ""; }}
                        disabled={submitting}
                    />
                    {#if attendeeSearch}
                        <button
                            type="button"
                            class="lvct-occ-dialog__search-clear"
                            aria-label={text("occClearSearch", "清空搜索")}
                            onclick={() => { attendeeSearch = ""; }}
                            disabled={submitting}
                        ><X size={13} strokeWidth={1.8} /></button>
                    {/if}
                </div>
                {#if onCreateContact}
                    <button
                        type="button"
                        class="b3-button b3-button--primary lvct-occ-dialog__new-btn"
                        onclick={() => openNewPanel()}
                        disabled={submitting}
                    >
                        <UserPlus size={13} strokeWidth={1.7} />
                        <span>{text("occNewContact", "新建联系人")}</span>
                    </button>
                {/if}
            </div>

            {#if newPanelOpen}
                <div class="lvct-occ-dialog__new-panel">
                    <div class="lvct-occ-dialog__new-head">
                        <div>
                            <strong>{text("occNewContact", "新建联系人")}</strong>
                            <span>{text("occNewContactDesc", "建档后直接加入本次活动，不用中断当前弹窗")}</span>
                        </div>
                        <button type="button" class="lvct-occ-dialog__icon-btn" aria-label={text("occClosePanel", "关闭新建联系人")} onclick={closeNewPanel}>
                            <X size={14} strokeWidth={1.8} />
                        </button>
                    </div>
                    <div class="lvct-occ-dialog__new-grid">
                        <div class="lvct-occ-dialog__row">
                            <label for="lvct-occ-new-name" class="lvct-occ-dialog__label">{text("occNewName", "姓名 *")}</label>
                            <input
                                id="lvct-occ-new-name"
                                bind:this={newNameEl}
                                class="b3-text-field lvct-occ-dialog__control"
                                type="text"
                                autocomplete="off"
                                placeholder={text("occNewNamePlaceholder", "如：王小明")}
                                bind:value={newName}
                                oninput={() => { newError = ""; }}
                                onkeydown={(event) => {
                                    if (isImeComposing(event)) return;
                                    if (event.key === "Enter") { event.preventDefault(); void createNewContact(); }
                                }}
                                disabled={creatingAttendee || submitting}
                            />
                        </div>
                        <div class="lvct-occ-dialog__row">
                            <label for="lvct-occ-new-group" class="lvct-occ-dialog__label">{text("occNewGroup", "分组")}</label>
                            <select id="lvct-occ-new-group" class="b3-select lvct-occ-dialog__control" bind:value={newGroup} disabled={creatingAttendee || submitting}>
                                {#each groupOptions as group (group)}
                                    <option value={group}>{group}</option>
                                {/each}
                            </select>
                        </div>
                        <div class="lvct-occ-dialog__row">
                            <label for="lvct-occ-new-org" class="lvct-occ-dialog__label">{text("occNewOrg", "单位/岗位（可选）")}</label>
                            <input
                                id="lvct-occ-new-org"
                                class="b3-text-field lvct-occ-dialog__control"
                                type="text"
                                autocomplete="off"
                                placeholder={text("occNewOrgPlaceholder", "如：新部门 产品经理")}
                                bind:value={newOrg}
                                disabled={creatingAttendee || submitting}
                            />
                        </div>
                        <div class="lvct-occ-dialog__row">
                            <label for="lvct-occ-new-phone" class="lvct-occ-dialog__label">{text("occNewPhone", "手机（可选）")}</label>
                            <input
                                id="lvct-occ-new-phone"
                                class="b3-text-field lvct-occ-dialog__control"
                                type="tel"
                                autocomplete="off"
                                placeholder={text("occNewPhonePlaceholder", "用于区分同名联系人")}
                                bind:value={newPhone}
                                disabled={creatingAttendee || submitting}
                            />
                        </div>
                    </div>
                    {#if newError}
                        <p class="lvct-form__error lvct-occ-dialog__inline-error" role="alert">{newError}</p>
                    {:else}
                        <p class="lvct-occ-dialog__new-hint">{newHint}</p>
                    {/if}
                    <div class="lvct-occ-dialog__new-actions">
                        <button type="button" class="b3-button b3-button--outline" onclick={closeNewPanel} disabled={creatingAttendee || submitting}>
                            {text("cancel", "取消")}
                        </button>
                        <button type="button" class="b3-button b3-button--primary" onclick={createNewContact} disabled={creatingAttendee || submitting}>
                            {creatingAttendee ? text("occCreatingPerson", "创建中…") : text("occCreateAndAdd", "建档并加入")}
                        </button>
                    </div>
                </div>
            {/if}

            {#if batchPanelOpen}
                <div class="lvct-occ-dialog__batch-panel">
                    <div class="lvct-occ-dialog__new-head">
                        <div>
                            <strong>{text("occBatchPaste", "批量粘贴名单")}</strong>
                            <span>{text("occBatchDesc", "已在本地的自动匹配，没在库的可以一键补建")}</span>
                        </div>
                        <button type="button" class="lvct-occ-dialog__icon-btn" aria-label={text("occClosePanel", "关闭新建联系人")} onclick={closeBatchPanel}>
                            <X size={14} strokeWidth={1.8} />
                        </button>
                    </div>
                    <textarea
                        bind:this={batchTextEl}
                        class="b3-text-field lvct-occ-dialog__batch-textarea"
                        rows="2"
                        placeholder={text("occBatchPlaceholder", "张三、李四、王五；也支持每行一个名字")}
                        bind:value={batchText}
                        disabled={creatingAttendee || submitting}
                    ></textarea>
                    <p class="lvct-occ-dialog__new-hint">{text("occBatchHint", "支持顿号、逗号、分号或换行分隔；同名联系人会提示手动选择。")}</p>
                    <div class="lvct-occ-dialog__batch-lists" bind:this={batchListsEl}>
                        {#if batchResult.matched.length > 0}
                            <div class="lvct-occ-dialog__batch-section">
                                <span class="lvct-occ-dialog__batch-section-title">{text("occBatchMatched", "已在名册 · {n} 人", { n: batchResult.matched.length })}</span>
                                {#each batchResult.matched as person (person.docId)}
                                    <label class="lvct-occ-dialog__batch-person">
                                        <input type="checkbox" checked data-batch-kind="match" data-doc-id={person.docId} disabled={creatingAttendee || submitting} />
                                        <span class="lvct-occ-dialog__batch-name">{person.name}</span>
                                        <span class="lvct-occ-dialog__batch-meta">{attendeeSubtitle(person, nameCounts)}</span>
                                        <span class="lvct-occ-dialog__batch-badge">{text("occBatchMatchedBadge", "已匹配")}</span>
                                    </label>
                                {/each}
                            </div>
                        {/if}
                        {#if batchResult.ambiguous.length > 0}
                            <div class="lvct-occ-dialog__batch-section">
                                <span class="lvct-occ-dialog__batch-section-title">{text("occBatchAmbiguous", "同名联系人 · 需手动选择")}</span>
                                {#each batchResult.ambiguous as item (item.name)}
                                    <div class="lvct-occ-dialog__batch-person is-ambiguous">
                                        <span class="lvct-occ-dialog__batch-name">{item.name}</span>
                                        <span class="lvct-occ-dialog__batch-meta">{text("occBatchAmbiguousHint", "名册中有 {n} 位同名，请在上方候选卡片里选", { n: item.candidates.length })}</span>
                                        <span class="lvct-occ-dialog__batch-badge lvct-occ-dialog__batch-badge--warn">{text("occBatchAmbiguousBadge", "需手选")}</span>
                                    </div>
                                {/each}
                            </div>
                        {/if}
                        {#if batchResult.missing.length > 0}
                            <div class="lvct-occ-dialog__batch-section">
                                <span class="lvct-occ-dialog__batch-section-title">{text("occBatchMissing", "未在名册 · {n} 人（将新建）", { n: batchResult.missing.length })}</span>
                                {#each batchResult.missing as name (name)}
                                    <label class="lvct-occ-dialog__batch-person">
                                        <input type="checkbox" checked data-batch-kind="new" data-name={name} disabled={creatingAttendee || submitting || !canBulkCreate} />
                                        <span class="lvct-occ-dialog__batch-name">{name}</span>
                                        <span class="lvct-occ-dialog__batch-meta">{text("occBatchWillCreate", "将按下方分组新建")}</span>
                                        <span class="lvct-occ-dialog__batch-badge">{text("occBatchNewBadge", "新建")}</span>
                                    </label>
                                {/each}
                            </div>
                        {/if}
                        {#if !batchText.trim()}
                            <p class="lvct-occ-dialog__batch-empty">{text("occBatchEmpty", "粘贴名单后，这里会显示已匹配和待新建的人。")}</p>
                        {/if}
                    </div>
                    {#if batchError}<p class="lvct-form__error lvct-occ-dialog__inline-error" role="alert">{batchError}</p>{/if}
                    <div class="lvct-occ-dialog__batch-foot">
                        <label class="lvct-occ-dialog__batch-group-label">
                            {text("occBatchGroup", "新联系人分组")}
                            <select class="b3-select lvct-occ-dialog__batch-group" bind:value={batchGroup} disabled={creatingAttendee || submitting}>
                                {#each groupOptions as group (group)}
                                    <option value={group}>{group}</option>
                                {/each}
                            </select>
                        </label>
                        <button type="button" class="b3-button b3-button--primary" onclick={applyBatch} disabled={creatingAttendee || submitting}>
                            {creatingAttendee ? text("occCreatingPerson", "创建中…") : text("occBatchAdd", "加入勾选名单")}
                        </button>
                    </div>
                </div>
            {/if}

            <div class="lvct-occ-dialog__filter-row">
                <span class="lvct-occ-dialog__filter-label">{text("occGroupLabel", "分组")}</span>
                <div class="lvct-occ-dialog__group-chips" role="group" aria-label={text("occGroupFilterAria", "按分组筛选")}>
                    {#each groupFacets as facet (facet.key)}
                        {#if facet.kind !== "recent" || facet.count > 0}
                            <button
                                type="button"
                                class="lvct-occ-dialog__group-pill"
                                class:is-active={activeGroup === facet.key}
                                aria-pressed={activeGroup === facet.key}
                                onclick={() => { activeGroup = facet.key; }}
                                disabled={submitting}
                            >
                                <span>{groupFacetLabel(facet)}</span>
                                <b>{facet.count}</b>
                            </button>
                        {/if}
                    {/each}
                </div>
            </div>

            <div class="lvct-occ-dialog__result-meta">
                <span><strong>{activeGroupLabel}</strong> <span>{text("occResultCount", "{shown} 人 · 已选 {selected} 人", { shown: visiblePeople.length, selected: selectedCount })}</span></span>
                <div class="lvct-occ-dialog__bulk-actions">
                    <button type="button" class="lvct-occ-dialog__soft-btn" onclick={selectCurrentAttendees} disabled={submitting || visiblePeople.length === 0}>
                        {text("occSelectCurrent", "全选当前")}
                    </button>
                    <button type="button" class="lvct-occ-dialog__soft-btn" onclick={clearCurrentAttendees} disabled={submitting || visiblePeople.length === 0}>
                        {text("occClearCurrent", "取消当前")}
                    </button>
                </div>
            </div>

            <div class="lvct-occ-dialog__people-grid">
                {#each visiblePeople as person (person.docId)}
                    <button
                        type="button"
                        class="lvct-occ-dialog__person-card"
                        class:is-selected={isAttendeeSelected(person.docId)}
                        aria-pressed={isAttendeeSelected(person.docId)}
                        aria-label={`${person.name}，${attendeeSubtitle(person, nameCounts)}`}
                        onclick={() => toggleAttendee(person)}
                        disabled={submitting}
                    >
                        <span class="lvct-occ-dialog__person-check" aria-hidden="true">{isAttendeeSelected(person.docId) ? "✓" : ""}</span>
                        <span class="lvct-occ-dialog__person-main">
                            <span class="lvct-occ-dialog__person-name">{person.name}</span>
                            <span class="lvct-occ-dialog__person-meta">{attendeeSubtitle(person, nameCounts)}</span>
                        </span>
                    </button>
                {/each}
            </div>

            {#if visiblePeople.length === 0 && !newPanelOpen && !batchPanelOpen}
                <div class="lvct-occ-dialog__empty">
                    {#if attendeeSearch.trim()}
                        <strong>{text("occNoMatchingPeople", "未找到匹配联系人")}</strong>
                        <span>{text("occNoMatchHint", "可以换个姓名、拼音首字母或单位再试。")}</span>
                        {#if canQuickCreate}
                            <button type="button" class="b3-button b3-button--primary" onclick={handleQuickCreateAttendee} disabled={creatingAttendee || submitting}>
                                <Plus size={12} strokeWidth={1.7} />
                                <span>{text("occQuickCreatePerson", "快速新建联系人「{name}」", { name: attendeeSearch.trim() })}</span>
                            </button>
                        {/if}
                    {:else if onlySelected}
                        <strong>{text("occSelectedEmptyTitle", "还没有选择联系人")}</strong>
                        <span>{text("occSelectedEmptyHint", "先回到全部联系人，点选要参加本次活动的人。")}</span>
                    {:else}
                        <strong>{text("occEmptyGroup", "这个分组还没有联系人")}</strong>
                        <span>{text("occEmptyGroupHint", "可以切换到其他分组，或直接搜索姓名。")}</span>
                    {/if}
                </div>
            {/if}

            <div class="lvct-occ-dialog__footer-hint">
                <span>{text("occPickerFooter", "共 {total} 位联系人，已选 {selected} 位", { total: people.length, selected: selectedCount })}</span>
                <span>{text("occPickerScrollHint", "候选区可滚动")}</span>
            </div>
            {#if attendeeError}<p class="lvct-form__error lvct-occ-dialog__inline-error" role="alert">{attendeeError}</p>{/if}
        </section>

        <div class="lvct-occ-dialog__row lvct-occ-dialog__check-row">
            <label class="b3-label">
                <input type="checkbox" bind:checked={deriveInteractions} disabled={submitting} />
                <span>{text("occDeriveCheckbox", "自动为所有参与者生成互动时间线并标记同场出席")}</span>
            </label>
        </div>

        <div class="lvct-occ-dialog__row">
            <label for="lvct-occ-input-source" class="lvct-occ-dialog__label">{text("occFieldSourceDoc", "关联思源笔记文档（可选）")}</label>
            <div class="lvct-occ-dialog__picker" bind:this={docPickerEl}>
                <div class="lvct-occ-dialog__doc-search">
                    <Search size={14} strokeWidth={1.8} class="lvct-occ-dialog__doc-icon" aria-hidden="true" />
                    <input
                        id="lvct-occ-input-source"
                        class="b3-text-field lvct-occ-dialog__doc-input"
                        type="search"
                        placeholder={text("occSourceDocPlaceholder", "搜索文档标题/路径，或直接粘贴 22 位文档 ID")}
                        bind:value={docSearch}
                        oninput={handleDocInput}
                        onfocus={() => {
                            docPickerOpen = !sourceDocId.trim();
                            if (docSearch.trim() && !sourceDocId.trim() && !normalizeManualDocId(docSearch) && docResults.length === 0) handleDocInput();
                        }}
                        onkeydown={(event) => {
                            if (isImeComposing(event)) return;
                            if (event.key === "Escape" && docPickerOpen) {
                                event.preventDefault();
                                event.stopPropagation();
                                docPickerOpen = false;
                            }
                        }}
                        disabled={submitting}
                    />
                    {#if sourceDocId.trim()}
                        <button
                            type="button"
                            class="lvct-occ-dialog__doc-clear"
                            onclick={clearSelectedDoc}
                            disabled={submitting}
                            aria-label={text("occClearSourceDoc", "清除关联文档")}
                            title={text("occClearSourceDoc", "清除关联文档")}
                        ><X size={12} strokeWidth={1.7} /></button>
                    {/if}
                </div>
                {#if docPickerOpen}
                    <ul class="lvct-occ-dialog__doc-results" role="listbox" aria-label={text("occDocResultsAria", "思源文档搜索结果")}>
                        {#if docSearching}
                            <li class="lvct-occ-dialog__doc-note">{text("occDocSearching", "正在搜索…")}</li>
                        {:else}
                            {#each docResults as hit (hit.id)}
                                <li>
                                    <button type="button" class="lvct-occ-dialog__doc-result" onclick={() => handleDocSelect(hit)}>
                                        <FileText size={13} strokeWidth={1.7} class="lvct-occ-dialog__doc-result-icon" aria-hidden="true" />
                                        <span class="lvct-occ-dialog__doc-result-main">
                                            <span class="lvct-occ-dialog__doc-result-title">{hit.content || hit.id}</span>
                                            <span class="lvct-occ-dialog__doc-result-path">{hit.hpath}</span>
                                        </span>
                                    </button>
                                </li>
                            {/each}
                            {#if docResults.length === 0 && !docSearchError}
                                <li class="lvct-occ-dialog__doc-note">
                                    {normalizeManualDocId(docSearch)
                                        ? text("occManualDocIdHint", "已识别文档 ID，可直接保存。")
                                        : text("occNoMatchingDocs", "未找到匹配文档，可直接粘贴文档 ID。")}
                                </li>
                            {/if}
                        {/if}
                    </ul>
                {/if}
            </div>
            {#if docSearchError}
                <p class="lvct-form__error lvct-occ-dialog__inline-error" role="alert">
                    {docSearchError}
                    <button type="button" class="b3-button b3-button--text b3-button--small" onclick={() => handleDocInput()}>
                        {text("occRetryDocSearch", "重试")}
                    </button>
                </p>
            {/if}
            {#if sourceDocId.trim()}
                <div class="lvct-occ-dialog__doc-summary">
                    <FileText size={12} strokeWidth={1.7} aria-hidden="true" />
                    <span class="lvct-occ-dialog__doc-summary-title">{docSelectedTitle || text("occManualDocId", "手动输入 ID")}</span>
                    <span class="lvct-occ-dialog__doc-summary-path">{docSelectedPath || sourceDocId}</span>
                </div>
                <label class="lvct-occ-dialog__sync-row b3-label">
                    <input type="checkbox" bind:checked={syncDocumentBlock} disabled={submitting} />
                    <span>{text("occSyncBlockCheckbox", "在关联思源笔记中同步插入/更新受控人脉双链摘要")}</span>
                </label>
            {/if}
        </div>

        <div class="lvct-occ-dialog__row">
            <label for="lvct-occ-input-note" class="lvct-occ-dialog__label">{text("occFieldNote", "活动备注（可选）")}</label>
            <textarea
                id="lvct-occ-input-note"
                class="b3-text-field fn__block lvct-occ-dialog__note"
                rows="2"
                placeholder={text("occNotePlaceholder", "记录这次活动的背景、菜单、照片或后续感谢事项…")}
                bind:value={note}
                disabled={submitting}
            ></textarea>
        </div>

        {#if errorText}
            <p class="lvct-form__error" role="alert">{errorText}</p>
        {/if}
    </div>

    <footer class="lvct-occ-dialog__footer">
        <button type="button" class="b3-button b3-button--outline" onclick={onClose} disabled={submitting}>
            {text("cancel", "取消")}
        </button>
        <button type="button" class="b3-button b3-button--primary" onclick={handleSave} disabled={submitting || selectedCount === 0}>
            {submitting ? text("occSaving", "保存中…") : initialOccasion ? text("wb1_occSaveEdit", "保存修改") : text("occSaveBtn", "保存活动")}
        </button>
    </footer>
</div>
