<script lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    import { requestErrorMessage } from "../../shared/error-presenter";
    /** 新建联系人弹窗 */
    import { ContactCreationError, ContactNameAmbiguityError, createContact } from "../../services/contacts";
    import type { ContactCreationPreview, ContactCreationRequest } from "../../services/contacts";
    import { emptyDraft } from "../../domain/person";
    import type { ContactDraft, ContactSummary } from "../../domain/person";
    import type { ContactsSettings } from "../../domain/model";
    import { checkCloseGuardItem, useCloseGuard } from "../close-guard";
    import { emitDataChanged } from "../../libs/data-events";
    import { translateText } from "../../domain/translation";
    import QuickFillDialog from "./QuickFillDialog.svelte";
    import GroupField from "./GroupField.svelte";
    import BirthdayField from "./BirthdayField.svelte";
    import RegionPicker from "./RegionPicker.svelte";
    import AmapAddressAssist from "./AmapAddressAssist.svelte";
    import { applyAmapTipToLocation, clearPreciseCoordsOnManualEdit, type AmapTipHit } from "../../domain/amap-search";
    import type { ContactLocation } from "../../domain/china-regions";
    import type { Person } from "../../domain/region";
    import OrgMultiSelect from "../org/OrgMultiSelect.svelte";
    import OrgComboBox from "../org/OrgComboBox.svelte";
    import LightweightOrgMetaFields from "../org/LightweightOrgMetaFields.svelte";
    import { newLightweightAffiliationId, type LightweightAffiliation } from "../../domain/lightweight-org";
    import type { OrgAffiliationKind } from "../../domain/org-membership";
    import { registerDialogEscapeScope } from "../../libs/dialog-escape-scope";
    import { ClipboardPaste } from "@lucide/svelte";
    import type { ContactExtendedDraft, ContactOrgAffiliationDraft } from "../../domain/contact-create";
    import { validateContactExtendedDraft } from "../../domain/contact-create";
    import { splitPhoneInput } from "../../domain/person-channels";
    import type { SelfIdentity, SelfIdentityChangePreview } from "../../domain/self-identity";
    import { onDestroy, onMount, tick, untrack } from "svelte";
    import NoteFactExtractor from "./NoteFactExtractor.svelte";
    import type { PersonFactItem } from "../../domain/doc-section";

    let {
        settings,
        i18n,
        availableGroups = [],
        people = [],
        initial,
        hostCloseChannel,
        onLoadOrgCandidates,
        onCreateOrganization,
        onValidateExtended,
        onCreateSelfProfile,
        onLoadSelfCandidates,
        onLoadPeople,
        onPreviewSelfIdentityChange,
        onApplySelfIdentityChange,
        onSaveExtended,
        amapEnabled = false,
        onCreated,
        onClose,
    }: {
        settings: ContactsSettings;
        i18n?: Readonly<Record<string, string>>;
        /** 当前名册中已使用的自定义分组；用于复用已有分组选项。 */
        availableGroups?: readonly string[];
        /** 现有联系人列表（用于计算高频常住地/老家置顶）。 */
        people?: readonly Person[];
        /** FAST-01.3：识别资料后预填的初始草稿（打开快照，不随外部变化） */
        initial?: ContactDraft;
        /** D-40：libs/dialog 注入的宿主关闭通道（X/Esc/遮罩经守卫路由）；缺省保持宿主原行为 */
        hostCloseChannel?: { request?: (close: () => void) => void };
        /** 新建后可选的扩展资料保存回调（组织、与我的关系、人物备注）。 */
        onLoadOrgCandidates?: () => Promise<ReadonlyArray<{ docId: string; name: string; archived?: boolean }>>;
        /** 当前没有合适组织时，跳转到统一的新建组织页面。 */
        onCreateOrganization?: (initialName?: string) => void | { docId: string; name: string } | Promise<void | { docId: string; name: string }>;
        /** 创建文档前核验已填写的补充资料是否满足前置条件。 */
        onValidateExtended?: (details: ContactExtendedDraft) => Promise<void>;
        /** 关系称谓缺少本人档案时，在当前草稿中完成本人档案设置。 */
        onCreateSelfProfile?: () => Promise<SelfIdentity | null>;
        onLoadSelfCandidates?: () => Promise<ContactSummary[]>;
        onLoadPeople?: () => Promise<readonly Person[]>;
        onPreviewSelfIdentityChange?: (personItemId: string) => Promise<SelfIdentityChangePreview>;
        onApplySelfIdentityChange?: (preview: SelfIdentityChangePreview) => Promise<SelfIdentity | null>;
        onSaveExtended?: (person: ContactSummary, details: ContactExtendedDraft) => Promise<void>;
        /** Phase 2B：地址搜索补全开关（默认 false = 零外网请求）；Key 从本机 localStorage 读取 */
        amapEnabled?: boolean;
        onCreated: (person: ContactSummary, options?: { openDetail?: boolean }) => void;
        onClose: () => void;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) =>
        translateText(i18n, key, fallback, values));

    // svelte-ignore state_referenced_locally
    let draft: ContactDraft = $state(initial ? { ...initial, tags: [...initial.tags] } : emptyDraft());
    // svelte-ignore state_referenced_locally
    let tagsText: string = $state(initial ? initial.tags.join(" ") : "");
    let running: boolean = $state(false);
    let groupValid = $state(true);
    let nameInvalid = $state(false);
    let errorText: string = $state("");
    let saved = $state(false);
    let creationPreview = $state<ContactCreationPreview | null>(null);
    let creationChoice = $state("");
    let creationRequest = $state<ContactCreationRequest | undefined>();
    /** 创建文档成功但补充资料保存失败时，重试只补写资料，避免再次创建同名联系人。 */
    let createdPerson = $state<ContactSummary | null>(null);
    const baseFieldsLocked = $derived(running || Boolean(creationRequest) || createdPerson !== null);
    let extraOpen = $state(false);
    let extraLoading = $state(false);
    let extraError = $state("");
    let creatingOrganization = $state(false);
    let alive = true;
    onDestroy(() => { alive = false; });
    let orgCandidates = $state<ReadonlyArray<{ docId: string; name: string; archived?: boolean }>>([]);
    let orgAffiliations = $state<ContactOrgAffiliationDraft[]>([]);
    let orgAffiliationKeys = $state<number[]>([]);
    let expandedOrgDetails = $state<Record<number, boolean>>({});
    let nextOrgAffiliationKey = 0;
    let organizationSelector: HTMLDivElement | undefined = $state();
    let removingOrganization = $state("");
    let removingOrgEntryKey = $state<number | null>(null);
    let organizationRemovalPanel: HTMLDivElement | undefined = $state();
    const selectedOrgDocIds = $derived([...new Set(orgAffiliations.map((entry) => entry.orgDocId).filter(Boolean))]);
    const orgSelectorCandidates = $derived([...orgCandidates, ...selectedOrgDocIds.filter((docId) => !orgCandidates.some((org) => org.docId === docId)).map((docId) => ({ docId, name: `${docId}（待核实）` }))]);
    let aliases = $state("");
    let relationshipLabels = $state("");
    let occupationsText = $state("");
    let note = $state("");
    let noteFacts: PersonFactItem[] = $state([]);
    let noteExtractBusy = $state(false);
    let lastNoteForFacts = $state(untrack(() => note.trim()));
    $effect(() => {
        const next = note.trim();
        untrack(() => {
            if (next === lastNoteForFacts) return;
            lastNoteForFacts = next;
            noteFacts = [];
        });
    });
    let residentLocation = $state<ContactLocation | undefined>(undefined);
    let hometownLocation = $state<ContactLocation | undefined>(undefined);
    let detailedAddress = $state("");
    let pickedAddress = $state("");

    function handleAmapAddressPick(hit: AmapTipHit) {
        const merged = applyAmapTipToLocation(residentLocation, hit, "resident");
        residentLocation = merged;
        detailedAddress = merged.rawText ?? "";
        pickedAddress = detailedAddress;
    }

    function handleAddressInput(event: Event) {
        const next = (event.currentTarget as HTMLInputElement).value;
        const hadPick = Boolean(pickedAddress);
        detailedAddress = next;
        if (hadPick && next.trim() !== pickedAddress.trim()) {
            residentLocation = clearPreciseCoordsOnManualEdit(residentLocation, pickedAddress, next);
            pickedAddress = "";
        }
    }
    let quickUnitCompany = $state("");
    let quickUnitFormalDocId = $state("");
    let quickUnitDept = $state("");
    let quickUnitTitle = $state("");
    let quickUnitKind = $state<OrgAffiliationKind>("work");
    let orgHistoryOpen = $state(false);
    let loadedPeople = $state<readonly Person[]>([]);
    const regionUsagePeople = $derived(people.length > 0 ? people : loadedPeople);
    onMount(() => {
        if (people.length === 0 && onLoadPeople) {
            void onLoadPeople().then((list) => {
                if (alive && Array.isArray(list)) loadedPeople = list;
            }).catch(() => {});
        }
        if (onLoadOrgCandidates && orgCandidates.length === 0) {
            void onLoadOrgCandidates().then((candidates) => {
                if (alive) orgCandidates = candidates;
            }).catch(() => {});
        }
    });
    let selfSetupOpen = $state(false);
    let selfSetupBusy = $state(false);
    let selfSetupError = $state("");
    let selfSetupNotice = $state("");
    let selfCandidates = $state<ContactSummary[]>([]);
    let selfCandidateItemId = $state("");
    let selfPreview = $state<SelfIdentityChangePreview | null>(null);
    let nameInput: HTMLInputElement | undefined = $state();
    const extendedSupported = $derived(Boolean(onSaveExtended));
    const currentPreview = $derived(creationPreview?.name === draft.name.trim() ? creationPreview : null);
    const quickOrgFormalCandidates = $derived(orgCandidates.filter((org) => !selectedOrgDocIds.includes(org.docId)));
    const moreSummary = $derived.by(() => {
        const parts: string[] = [];
        if (quickUnitCompany.trim() || orgAffiliations.length > 0) parts.push(text("c3_1254_contacts_summaryUnit", "单位"));
        if (occupationsText.trim()) parts.push(text("c3_1254_contacts_summaryCareer", "职业特长"));
        if (draft.birthday.trim() || draft.website.trim() || residentLocation || hometownLocation || detailedAddress.trim()) {
            parts.push(text("c3_1254_contacts_summaryRegion", "地区地址"));
        }
        if (relationshipLabels.trim() || aliases.trim()) parts.push(text("c3_1254_contacts_summaryRelation", "关系"));
        if (tagsText.trim()) parts.push(text("c3_1254_contacts_summaryTags", "标签"));
        if (parts.length === 0) return text("c3_1254_contacts_moreSummaryEmpty", "按需展开，均可留空");
        return text("c3_1254_contacts_moreSummaryFilled", "已填：{fields}", {
            fields: parts.join(text("c3_1254_contacts_listSep", "、")),
        });
    });
    function emptyOrgAffiliation(): ContactOrgAffiliationDraft {
        return { orgDocId: "", orgDepartment: "", orgTitle: "", orgJoinedOn: "", orgLeftOn: "", orgStatus: "active", orgStatusLabel: "", orgAffiliationKind: "unspecified", orgNote: "" };
    }
    function appendOrgAffiliation(orgDocId: string, historical = false): void {
        if (running || creatingOrganization) return;
        const index = orgAffiliations.length;
        const original = orgAffiliations.find((entry) => entry.orgDocId === orgDocId);
        orgAffiliations = [...orgAffiliations, { ...emptyOrgAffiliation(), orgDocId, orgStatus: historical ? "former" : "active",
            orgAffiliationKind: historical ? original?.orgAffiliationKind ?? "unspecified" : "unspecified" }];
        orgAffiliationKeys = [...orgAffiliationKeys, ++nextOrgAffiliationKey];
        patchOrgAffiliation(index, { orgDocId });
        if (historical || orgCandidates.find((org) => org.docId === orgDocId)?.archived) expandedOrgDetails = { ...expandedOrgDetails, [orgAffiliationKeys[index]]: true };
    }
    function removeOrgAffiliation(index: number): void {
        const removedKey = orgAffiliationKeys[index];
        orgAffiliations = orgAffiliations.filter((_, current) => current !== index);
        orgAffiliationKeys = orgAffiliationKeys.filter((_, current) => current !== index);
        const nextExpanded = { ...expandedOrgDetails };
        delete nextExpanded[removedKey];
        expandedOrgDetails = nextExpanded;
    }
    function toggleOrgAffiliation(orgDocId: string): void {
        if (running || creatingOrganization || extraLoading) return;
        if (selectedOrgDocIds.includes(orgDocId)) {
            const entries = orgAffiliations
                .map((entry, index) => ({ entry, index }))
                .filter(({ entry }) => entry.orgDocId === orgDocId);
            if (entries.length > 1) removingOrganization = orgDocId;
            else if (entries[0] && orgAffiliationHasDetails(entries[0].entry)) removingOrgEntryKey = orgAffiliationKeys[entries[0].index];
            else removeOrganizationAffiliations(orgDocId);
        } else appendOrgAffiliation(orgDocId);
    }
    function orgAffiliationHasDetails(entry: ContactOrgAffiliationDraft): boolean {
        return entry.orgAffiliationKind !== "unspecified" || entry.orgStatus !== "active"
            || [entry.orgDepartment, entry.orgTitle, entry.orgJoinedOn, entry.orgLeftOn, entry.orgStatusLabel, entry.orgNote].some((value) => Boolean(value?.trim()));
    }
    function requestRemoveOrgAffiliation(index: number): void {
        if (running || creatingOrganization) return;
        const entry = orgAffiliations[index];
        if (!entry) return;
        if (orgAffiliationHasDetails(entry)) removingOrgEntryKey = orgAffiliationKeys[index];
        else removeOrgAffiliation(index);
    }
    function removeOrganizationAffiliations(docId: string): void {
        for (let index = orgAffiliations.length - 1; index >= 0; index -= 1) {
            if (orgAffiliations[index].orgDocId === docId) removeOrgAffiliation(index);
        }
        removingOrganization = "";
        removingOrgEntryKey = null;
        void tick().then(focusOrganizationSelector);
    }
    function removePendingOrgAffiliation(): void {
        if (removingOrgEntryKey === null) return;
        const index = orgAffiliationKeys.indexOf(removingOrgEntryKey);
        if (index >= 0) removeOrgAffiliation(index);
        removingOrgEntryKey = null;
        void tick().then(focusOrganizationSelector);
    }
    function focusOrganizationSelector(): void {
        organizationSelector?.querySelector<HTMLButtonElement>(".lvct-org-multi__trigger")?.focus({ preventScroll: true });
    }
    function keepOrganizationAffiliations(): void {
        removingOrganization = "";
        removingOrgEntryKey = null;
        void tick().then(focusOrganizationSelector);
    }
    function organizationName(docId: string): string {
        return orgCandidates.find((organization) => organization.docId === docId)?.name ?? `${docId}（待核实）`;
    }
    function filledOrgDetails(entry: ContactOrgAffiliationDraft): number {
        return [entry.orgDepartment, entry.orgTitle, entry.orgJoinedOn, entry.orgLeftOn, entry.orgStatusLabel, entry.orgNote].filter((value) => value?.trim()).length;
    }
    $effect(() => {
        if ((!removingOrganization && removingOrgEntryKey === null) || !organizationRemovalPanel) return;
        organizationRemovalPanel.focus({ preventScroll: true });
        return registerDialogEscapeScope(organizationRemovalPanel, keepOrganizationAffiliations);
    });
    function patchOrgAffiliation(index: number, patch: Partial<ContactOrgAffiliationDraft>): void {
        orgAffiliations = orgAffiliations.map((entry, current) => {
            if (current !== index) return entry;
            const updated = { ...entry, ...patch };
            const organization = orgCandidates.find((org) => org.docId === updated.orgDocId);
            if (organization?.archived) updated.orgStatus = "former";
            if (organization?.name.trim() === "家庭") updated.orgAffiliationKind = "family";
            if (updated.orgStatus === "active") updated.orgLeftOn = "";
            return updated;
        });
    }
    function changeOrgStatus(index: number, status: ContactOrgAffiliationDraft["orgStatus"]): void {
        orgAffiliations = orgAffiliations.map((entry, current) => current === index
            ? { ...entry, orgStatus: status, orgLeftOn: status === "active" ? "" : entry.orgLeftOn } : entry);
        if (status === "former") expandedOrgDetails = { ...expandedOrgDetails, [orgAffiliationKeys[index]]: true };
    }
    // FAST-01.1：粘贴并识别（识别结果经勾选后回填草稿，不直接写库）
    let quickFillOpen = $state(false);
    function applyQuickFill(patch: {
        name?: string; phone?: string; email?: string; wechat?: string;
        website?: string; birthday?: string; isLunar?: boolean; lunarLeap?: boolean; group?: string;
        tagsAppend: string[];
    }) {
        if (patch.name !== undefined) draft.name = patch.name;
        if (patch.phone !== undefined) draft.phone = patch.phone;
        if (patch.email !== undefined) draft.email = patch.email;
        if (patch.wechat !== undefined) draft.wechat = patch.wechat;
        if (patch.website !== undefined) draft.website = patch.website;
        if (patch.birthday !== undefined) draft.birthday = patch.birthday;
        if (patch.isLunar !== undefined) draft.isLunar = patch.isLunar;
        if (patch.lunarLeap !== undefined) draft.lunarLeap = patch.lunarLeap;
        if (patch.group !== undefined) draft.group = patch.group;
        if (patch.tagsAppend.length) {
            const tags = tagsText.split(/[，,、\s]+/).map((tag) => tag.trim()).filter(Boolean);
            for (const tag of patch.tagsAppend) if (!tags.includes(tag)) tags.push(tag);
            tagsText = tags.join(" ");
        }
    }
    // B06：新建草稿给出明细 + 「保存并离开」（persist 抛错则留在原地；返回已创建联系人并在 finally 释放 running，确保关闭守卫与后续直达导航不被忙碌态拦截）
    async function persist(): Promise<ContactSummary> {
        if (removingOrganization || removingOrgEntryKey !== null) throw new Error("请先确认是否移除组织经历。");
        if (!groupValid) throw new Error(text("groupCustomEmpty", "请输入分组名称。"));
        const tags = tagsText.split(/[，,、\s]+/).map((tag) => tag.trim()).filter((tag) => tag.length > 0);
        running = true;
        try {
            const mergedMemberships = orgAffiliations.filter((entry) => entry.orgDocId).map((entry) => ({ ...entry }));
            const trimmedUnit = quickUnitCompany.trim();
            let lightweightOrgs: LightweightAffiliation[] | undefined;
            if (trimmedUnit) {
                if (quickUnitFormalDocId) {
                    /* 上方单位与下方多段经历共用同一组织集合：已有该组织经历（含 former）时只补空字段，
                       绝不把已选「已离开/毕业」的同组织再重复插入一条 active 当前归属。 */
                    const existingUnitMembership = mergedMemberships.find((entry) => entry.orgDocId === quickUnitFormalDocId);
                    if (existingUnitMembership) {
                        if (!existingUnitMembership.orgDepartment && quickUnitDept.trim()) existingUnitMembership.orgDepartment = quickUnitDept.trim();
                        if (!existingUnitMembership.orgTitle && quickUnitTitle.trim()) existingUnitMembership.orgTitle = quickUnitTitle.trim();
                    } else {
                        const matchedOrg = orgCandidates.find((org) => org.docId === quickUnitFormalDocId);
                        mergedMemberships.unshift({
                            orgDocId: quickUnitFormalDocId,
                            orgDepartment: quickUnitDept.trim(),
                            orgTitle: quickUnitTitle.trim(),
                            orgJoinedOn: "",
                            orgLeftOn: "",
                            orgStatus: matchedOrg?.archived ? "former" : "active",
                            orgStatusLabel: "",
                            orgAffiliationKind: matchedOrg?.name.trim() === "家庭" ? "family" : quickUnitKind,
                            orgNote: "",
                        });
                    }
                } else {
                    lightweightOrgs = [{
                        id: newLightweightAffiliationId(),
                        company: trimmedUnit,
                        ...(quickUnitDept.trim() ? { department: quickUnitDept.trim() } : {}),
                        ...(quickUnitTitle.trim() ? { title: quickUnitTitle.trim() } : {}),
                        kind: quickUnitKind,
                        updatedAt: Date.now(),
                    }];
                }
            }
            const firstOrg = mergedMemberships.find((entry) => entry.orgDocId) ?? emptyOrgAffiliation();
            const locations = (residentLocation || hometownLocation)
                ? { ...(residentLocation ? { resident: residentLocation } : {}), ...(hometownLocation ? { hometown: hometownLocation } : {}) }
                : undefined;
            const phoneValues = splitPhoneInput(draft.phone);
            const saveMultiPhones = Boolean(onSaveExtended) && phoneValues.length > 1;
            const contactDraft = onSaveExtended
                ? { ...draft, phone: phoneValues[0] ?? "", tags }
                : { ...draft, tags };
            const extendedDetails: ContactExtendedDraft = { orgMemberships: mergedMemberships,
                orgDocId: firstOrg.orgDocId, orgDepartment: firstOrg.orgDepartment, orgTitle: firstOrg.orgTitle,
                orgJoinedOn: firstOrg.orgJoinedOn, orgAffiliationKind: firstOrg.orgAffiliationKind, aliases, relationshipLabels, occupations: occupationsText, note,
                ...(saveMultiPhones ? { phoneValues } : {}),
                ...(detailedAddress.trim() ? { address: detailedAddress.trim() } : {}),
                ...(locations ? { locations } : {}),
                ...(lightweightOrgs ? { lightweightOrgs } : {}),
                ...(noteFacts.length ? { noteFacts: noteFacts.map((fact) => ({ ...fact })) } : {}) };
            const affiliationErrors = validateContactExtendedDraft(extendedDetails);
            if (affiliationErrors.length) {
                expandedOrgDetails = Object.fromEntries(orgAffiliationKeys.map((key) => [key, true]));
                throw new Error(affiliationErrors.join("；"));
            }
            if (!createdPerson && onValidateExtended) await onValidateExtended(extendedDetails);
            const person = createdPerson ?? await createContact(settings, contactDraft, {
                request: creationRequest,
                allowSameName: currentPreview !== null && creationChoice === "new",
                reuseDocId: currentPreview && creationChoice !== "new" ? creationChoice || undefined : undefined,
            });
            createdPerson = person;
            emitDataChanged({ topics: ["people"], docIds: [person.docId] });
            if (onSaveExtended) {
                try {
                    await onSaveExtended($state.snapshot(person), extendedDetails);
                } catch (error) {
                    throw new Error(`联系人已创建，但补充资料保存失败：${requestErrorMessage(error)}`);
                }
            }
            saved = true;
            return $state.snapshot(person);
        } catch (error) {
            if (error instanceof ContactNameAmbiguityError) {
                creationPreview = error.preview;
                creationChoice = "";
            }
            if (error instanceof ContactCreationError) creationRequest = error.request;
            throw error;
        } finally { running = false; }
    }
    async function openExtended(): Promise<void> {
        extraOpen = true;
        if (!onLoadOrgCandidates || extraLoading || orgCandidates.length > 0) return;
        extraLoading = true;
        extraError = "";
        try {
            const candidates = await onLoadOrgCandidates();
            if (alive) orgCandidates = candidates;
        }
        catch (error) { if (alive) extraError = requestErrorMessage(error); }
        finally { if (alive) extraLoading = false; }
    }
    function toggleExtended(): void {
        if (extraOpen) {
            extraOpen = false;
            return;
        }
        void openExtended();
    }
    async function reloadOrgCandidates(): Promise<void> {
        orgCandidates = [];
        extraError = "";
        await openExtended();
    }
    function isSelfProfileRequiredError(error: unknown): boolean {
        const message = error instanceof Error ? error.message : String(error ?? "");
        const expected = [
            text("err.self.requiredForCreateRelation", ""),
            text("err.self.requiredForSaveRelation", ""),
        ].filter(Boolean);
        return expected.some((item) => message === item);
    }

    async function openSelfSetup(): Promise<void> {
        selfSetupOpen = true;
        selfSetupError = "";
        selfSetupNotice = "";
        if (!onLoadSelfCandidates || selfCandidates.length > 0 || selfSetupBusy) return;
        selfSetupBusy = true;
        try { selfCandidates = await onLoadSelfCandidates(); }
        catch (error) { selfSetupError = requestErrorMessage(error); }
        finally { selfSetupBusy = false; }
    }
    async function createSelfProfileFromContact(): Promise<void> {
        if (!onCreateSelfProfile || selfSetupBusy) return;
        selfSetupBusy = true;
        selfSetupError = "";
        selfSetupNotice = "";
        try {
            const identity = await onCreateSelfProfile();
            if (!identity) throw new Error("本人档案未建立，请检查结果后重试");
            selfSetupOpen = false;
            selfSetupNotice = "本人档案已设置；当前联系人草稿已保留，请继续创建。";
            errorText = "";
        } catch (error) { selfSetupError = requestErrorMessage(error); }
        finally { selfSetupBusy = false; }
    }
    async function previewSelfCandidate(): Promise<void> {
        if (!onPreviewSelfIdentityChange || !selfCandidateItemId || selfSetupBusy || selfPreview) return;
        selfSetupBusy = true;
        selfSetupError = "";
        try { selfPreview = await onPreviewSelfIdentityChange(selfCandidateItemId); }
        catch (error) { selfSetupError = requestErrorMessage(error); }
        finally { selfSetupBusy = false; }
    }
    async function confirmSelfCandidate(): Promise<void> {
        if (!onApplySelfIdentityChange || !selfPreview || selfSetupBusy) return;
        selfSetupBusy = true;
        selfSetupError = "";
        try {
            const identity = await onApplySelfIdentityChange(selfPreview);
            if (!identity) throw new Error("本人身份未指定，请核实后重试");
            const targetName = selfPreview.target?.name ?? "所选联系人";
            selfPreview = null;
            selfSetupOpen = false;
            selfSetupNotice = `已将「${targetName}」设为本人；当前联系人草稿已保留，请继续创建。`;
            errorText = "";
        } catch (error) { selfSetupError = requestErrorMessage(error); }
        finally { selfSetupBusy = false; }
    }
    async function createOrganizationFromContact(initialName?: string): Promise<void> {
        if (!onCreateOrganization || creatingOrganization || running) return;
        creatingOrganization = true;
        extraError = "";
        try {
            const created = await onCreateOrganization(initialName);
            if (!alive) return;
            await reloadOrgCandidates();
            if (!alive || !created) return;
            if (!orgCandidates.some((org) => org.docId === created.docId)) orgCandidates = [...orgCandidates, created];
            if (orgAffiliations.some((entry) => entry.orgDocId === created.docId)) return;
            const index = orgAffiliations.length;
            orgAffiliations = [...orgAffiliations, { ...emptyOrgAffiliation(), orgDocId: created.docId }];
            orgAffiliationKeys = [...orgAffiliationKeys, ++nextOrgAffiliationKey];
            patchOrgAffiliation(index, { orgDocId: created.docId });
        } catch (error) {
            if (alive) extraError = requestErrorMessage(error);
        } finally {
            if (alive) creatingOrganization = false;
            await tick();
            const trigger = organizationSelector?.querySelector<HTMLButtonElement>(".lvct-org-multi__trigger");
            if (alive && trigger?.isConnected && !trigger.disabled) trigger.focus({ preventScroll: true });
        }
    }
    function draftChanges(): string[] {
        if (saved) return [];
        const changes: string[] = [];
        const empty = text("guardEmpty", "（空）");
        const fields = [
            [text("formName", "姓名"), "name"], [text("formPhone", "电话"), "phone"],
            [text("formEmail", "邮箱"), "email"], [text("formWechat", "微信"), "wechat"],
            [text("formWebsite", "网站"), "website"], [text("formBirthday", "生日"), "birthday"],
            [text("formGroup", "分组"), "group"],
        ] as const;
        for (const [label, key] of fields) {
            if (String(draft[key]).trim().length > 0) {
                changes.push(text("guardFieldChange", "{field}：{from} → {to}", { field: label, from: empty, to: String(draft[key]) }));
            }
        }
        if (draft.isLunar) changes.push(text("guardFieldChange", "{field}：{from} → {to}", { field: text("formLunar", "农历生日"), from: empty, to: "✓" }));
        if (tagsText.trim().length > 0) changes.push(text("guardTagsChange", "标签：{from} → {to}", { from: empty, to: tagsText }));
        if (orgAffiliations.some((entry) => entry.orgDocId || entry.orgDepartment || entry.orgTitle || entry.orgJoinedOn || entry.orgLeftOn || entry.orgStatusLabel.trim() || entry.orgNote?.trim())) changes.push("组织归属补充资料已填写");
        if (relationshipLabels.trim()) changes.push("与我的关系已填写");
        if (aliases.trim()) changes.push("别名/称呼已填写");
        if (occupationsText.trim()) changes.push("职业／技能专长已填写");
        if (residentLocation || hometownLocation || detailedAddress.trim()) changes.push("常住地/籍贯/详细地址已填写");
        if (quickUnitCompany.trim() || quickUnitDept.trim() || quickUnitTitle.trim()) changes.push("单位与职务已填写");
        if (note.trim()) changes.push("人物备注已填写");
        if (noteFacts.length) changes.push(text("c3_1255_contacts_noteExtractStagedGuard", "已确认 {p0} 条待随联系人写入的要点", { p0: noteFacts.length }));
        return changes;
    }
    let formRoot: HTMLDivElement | undefined = $state();
    const closeGuardItem = {
        busy: () => running || creatingOrganization || extraLoading || Boolean(removingOrganization) || removingOrgEntryKey !== null || noteExtractBusy,
        dirty: () => !saved && (JSON.stringify(draft) !== JSON.stringify(emptyDraft()) || tagsText.trim().length > 0 || orgAffiliations.some((entry) => Boolean(entry.orgDocId || entry.orgDepartment || entry.orgTitle || entry.orgJoinedOn || entry.orgLeftOn || entry.orgStatusLabel.trim() || entry.orgNote?.trim())) || Boolean(aliases.trim() || relationshipLabels.trim() || occupationsText.trim() || note.trim() || noteFacts.length || residentLocation || hometownLocation || detailedAddress.trim() || quickUnitCompany.trim() || quickUnitDept.trim() || quickUnitTitle.trim())),
        changes: () => [...draftChanges(), ...(creationRequest ? [text("contactCheckpointWarning", "原请求断点仅保留在当前窗口。关闭不会删除已保存文档；请核实后继续，不能凭同名重新建档。")] : [])],
        save: async () => {
            const person = await persist();
            onCreated(person, { openDetail: false });
        },
    };
    const guardedClose = useCloseGuard(closeGuardItem);
    export function requestClose(): Promise<boolean> {
        return checkCloseGuardItem(closeGuardItem);
    }
    /* D-40：宿主 X/Esc/遮罩经同一守卫路由（返回 Promise 供拦截层重入门） */
    $effect(() => {
        if (hostCloseChannel) hostCloseChannel.request = (close) => guardedClose(close);
    });

    /* D-35：错误出现时焦点迁入错误块（键盘/读屏用户可 Tab 继续操作） */
    let errorEl: HTMLElement | undefined = $state();
    $effect(() => {
        if (errorText && errorEl) errorEl.focus();
    });

    async function submit(openDetail = false) {
        if (running || creatingOrganization || extraLoading || removingOrganization || noteExtractBusy) return;
        nameInvalid = draft.name.trim().length === 0;
        if (nameInvalid) {
            errorText = "";
            await tick();
            nameInput?.focus();
            return;
        }
        running = true;
        errorText = "";
        try {
            const person = await persist();
            onCreated(person, { openDetail });
            onClose();
        } catch (error) {
            errorText = requestErrorMessage(error);
            if (isSelfProfileRequiredError(error)) void openSelfSetup();
        } finally {
            running = false;
        }
    }

    function handleKeydown(event: KeyboardEvent) {
        if (event.defaultPrevented || isImeComposing(event)) return;
        const shortcut = (event.ctrlKey || event.metaKey) && event.key === "Enter";
        const plainEnter = event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
        if (!shortcut && !plainEnter) return;
        if (plainEnter) {
            const target = event.target instanceof HTMLElement ? event.target : null;
            if (!(target instanceof HTMLInputElement) || target.disabled || target.readOnly || target.closest(".lvct-org-multi, .lvct-org-combo, .lvct-picker, [role='combobox']")) return;
        }
        if (quickFillOpen || removingOrganization || removingOrgEntryKey !== null || selfSetupOpen) return;
        const ownPanel = formRoot?.closest(".lvct-dialog-panel");
        const panels = document.querySelectorAll(".lvct-dialog-panel");
        const topPanel = panels.length > 0 ? panels[panels.length - 1] : null;
        if (ownPanel && topPanel && ownPanel !== topPanel) return;
        const blockers = document.querySelectorAll<HTMLElement>(".b3-dialog, .lvct-confirm-dialog-root, .lvct-closeguard, .lvct-card-viewer-modal");
        for (const blocker of blockers) {
            if (ownPanel && blocker.contains(ownPanel)) continue;
            return;
        }
        event.preventDefault();
        void submit(false);
    }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="lvct-form" bind:this={formRoot}>
    <div class="lvct-form__toolbar">
        <button type="button" class="b3-button b3-button--text lvct-form__toolbar-btn" disabled={baseFieldsLocked} onclick={() => (quickFillOpen = true)}>
            <ClipboardPaste size={14} strokeWidth={1.6} />{text("qfOpen", "粘贴并识别")}
        </button>
    </div>
    <fieldset class="lvct-form__fields" disabled={baseFieldsLocked}>
    <label class="lvct-form__item">
        <span>{text("formName", "姓名")} <b class="ft__error">*</b></span>
        <input id="lvct-contact-name" class="b3-text-field fn__block" bind:this={nameInput} type="text" bind:value={draft.name} placeholder={text("formNameHint", "联系人文档名将以此为题")} aria-invalid={nameInvalid} aria-describedby={nameInvalid ? "lvct-contact-name-error" : undefined} oninput={() => { if (draft.name.trim()) nameInvalid = false; }} />
        {#if nameInvalid}<small id="lvct-contact-name-error" class="lvct-form__error" role="alert">{text("c3_1252_contacts_0193", "请输入联系人姓名")}</small>{/if}
    </label>
    <div class="lvct-form__grid">
        <label class="lvct-form__item">
            <span>{text("formPhone", "电话")}</span>
            <input class="b3-text-field fn__block" type="tel" bind:value={draft.phone} placeholder={text("c3_1253_contacts_phoneMultiPlaceholder", "多个号码用顿号或分号分隔")} />
        </label>
        <label class="lvct-form__item">
            <span>{text("formWechat", "微信")}</span>
            <input class="b3-text-field fn__block" type="text" bind:value={draft.wechat} />
        </label>
        <label class="lvct-form__item">
            <span>{text("formEmail", "邮箱")}</span>
            <input class="b3-text-field fn__block" type="email" bind:value={draft.email} />
        </label>
        <GroupField {i18n} value={draft.group} onValueChange={(value) => (draft.group = value)} onValidityChange={(valid) => (groupValid = valid)} label={text("formGroup", "分组")} ungroupedLabel={text("formUngrouped", "未分组")} {availableGroups} disabled={baseFieldsLocked} />
    </div>
    </fieldset>
    {#if extendedSupported}
        <div class="lvct-form__item lvct-add-person__note">
            <label class="lvct-add-person__note-field">
                <span>{text("c3_1254_contacts_noteLabel", "备注（想到什么写什么）")}</span>
                <textarea class="b3-text-field fn__block" rows="2" maxlength="5000" bind:value={note} disabled={running} placeholder={text("c3_1254_contacts_notePlaceholder", "比如：怎么认识的、近况、聊过什么、需要记的事…")}></textarea>
                <small class="lvct-form__hint">{text("c3_1254_contacts_noteHint", "先随手记一句，之后可在完整档案里继续补充。")}</small>
            </label>
            <NoteFactExtractor
                {i18n}
                note={note}
                mode="staged"
                disabled={running}
                onConfirm={(facts) => { noteFacts = facts.map((fact) => ({ ...fact })); }}
                onBusyChange={(busy) => { noteExtractBusy = busy; }}
            />
        </div>
    {/if}
    {#if extendedSupported}
        <section class="lvct-form__optional" aria-labelledby="lvct-contact-extra-toggle">
            <div class="lvct-add-person__more-head">
                <button id="lvct-contact-extra-toggle" type="button" class="b3-button b3-button--text lvct-form__optional-toggle" aria-expanded={extraOpen} aria-controls={extraOpen ? "lvct-contact-extra-body" : undefined} onclick={toggleExtended} disabled={running || !!creationRequest}>
                    {extraOpen ? text("c3_1254_contacts_moreCollapse", "收起更多资料") : text("c3_1254_contacts_moreToggle", "更多资料（可选）")}
                </button>
                <small class="lvct-add-person__more-summary ft__smaller ft__on-surface">{moreSummary}</small>
            </div>
            {#if extraOpen}
                <div id="lvct-contact-extra-body" class="lvct-form__optional-body">
                    <p id="lvct-contact-extra-title" class="ft__smaller ft__on-surface">{text("c3_1254_contacts_moreHint", "以下均可留空，保存后可在完整档案随时修改。")}</p>
                    <div class="lvct-add-person__group" role="group" aria-label={text("c3_1254_contacts_groupOrg", "单位与组织")}>
                        <b class="lvct-add-person__group-title">{text("c3_1254_contacts_groupOrg", "单位与组织")}</b>
                        <label class="lvct-form__item">
                            <span>{text("formUnit", "单位 / 机构（选填，选已有机构或直接输入）")}</span>
                            <OrgComboBox {i18n}
                                formalOrgs={quickOrgFormalCandidates}
                                people={regionUsagePeople as any}
                                value={quickUnitCompany}
                                selectedFormalDocId={quickUnitFormalDocId}
                                disabled={running || creatingOrganization}
                                onCreateFormal={onCreateOrganization ? (name) => void createOrganizationFromContact(name).then(() => {
                                    const created = orgCandidates.find((c) => c.name.trim() === name.trim());
                                    if (created) {
                                        quickUnitCompany = created.name;
                                        quickUnitFormalDocId = created.docId;
                                    }
                                }) : undefined}
                                onChange={(sel) => {
                                    quickUnitCompany = sel.company;
                                    quickUnitFormalDocId = sel.formalOrgDocId;
                                }}
                            />
                        </label>
                        {#if quickUnitCompany.trim()}
                            <LightweightOrgMetaFields {i18n} showKind={false} bind:department={quickUnitDept} bind:title={quickUnitTitle} disabled={running} />
                        {/if}
                        {#if onLoadOrgCandidates}
                            <button
                                type="button"
                                class="b3-button b3-button--outline b3-button--small lvct-add-person__org-history-toggle"
                                style="border-radius: var(--lv-r-pill, 9999px); min-height: 44px;"
                                aria-expanded={orgHistoryOpen}
                                aria-controls={orgHistoryOpen ? "lvct-add-person-org-history" : undefined}
                                disabled={running || creatingOrganization}
                                onclick={() => { orgHistoryOpen = !orgHistoryOpen; if (orgHistoryOpen && orgCandidates.length === 0) void openExtended(); }}
                            >
                                {orgHistoryOpen ? text("wd1_addPersonCollapseOrgHistory", "收起多段组织经历 / 起止日期") : text("wd1_addPersonExpandOrgHistory", "展开多段组织经历 / 起止日期")}
                            </button>
                            {#if orgHistoryOpen}
                                <div id="lvct-add-person-org-history" class="lvct-add-person__group" role="group" aria-label={text("formOrgGroup", "单位与组织经历")}>
                                    <b>{text("formOrgHistory", "组织经历（可选，可选择多个组织）")}</b>
                                    <div class="lvct-add-person__org-selector" bind:this={organizationSelector}>
                                        <OrgMultiSelect {i18n} items={orgSelectorCandidates} value={selectedOrgDocIds} disabled={running || extraLoading || Boolean(removingOrganization) || removingOrgEntryKey !== null} creating={creatingOrganization}
                                            onToggle={toggleOrgAffiliation} onCreate={onCreateOrganization ? (name) => void createOrganizationFromContact(name) : undefined} />
                                    </div>
                                    {#if removingOrganization || removingOrgEntryKey !== null}
                                        <div class="lvct-add-person__org-confirm" role="alertdialog" aria-modal="false" aria-label="取消组织的全部经历" tabindex="-1" bind:this={organizationRemovalPanel}
                                            onkeydown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); keepOrganizationAffiliations(); } }}>
                                            {#if removingOrganization}
                                                <p>{text("c3_1252_contacts_0076", "取消选择「")}{organizationName(removingOrganization)}{text("c3_1252_contacts_0194", "」将移除该组织的全部")} {orgAffiliations.filter((entry) => entry.orgDocId === removingOrganization).length} {text("c3_1252_contacts_0195", "条未保存经历，包括已填写的历史资料。")}</p>
                                            {:else}
                                                {@const pendingIndex = orgAffiliationKeys.indexOf(removingOrgEntryKey as number)}
                                                <p>{text("c3_1252_contacts_0196", "移除「")}{pendingIndex >= 0 ? organizationName(orgAffiliations[pendingIndex].orgDocId) : "该组织"}{text("c3_1252_contacts_0197", "」这条经历将丢失已填写的组织资料。")}</p>
                                            {/if}
                                            <button type="button" class="b3-button b3-button--cancel" onclick={keepOrganizationAffiliations}>{text("c3_1252_contacts_0078", "保留经历")}</button>
                                            <button type="button" class="b3-button b3-button--outline" onclick={() => removingOrganization ? removeOrganizationAffiliations(removingOrganization) : removePendingOrgAffiliation()}>{removingOrganization ? "确认移除全部经历" : "确认移除这条经历"}</button>
                                        </div>
                                    {/if}
                                    {#each orgAffiliations as affiliation, index (orgAffiliationKeys[index])}
                                        <div class="lvct-add-person__org-draft" data-org-doc-id={affiliation.orgDocId} data-entry-id={orgAffiliationKeys[index]}>
                                            <div class="lvct-add-person__org-head">
                                                <strong>{organizationName(affiliation.orgDocId)}</strong>
                                                <button type="button" class="b3-button b3-button--text" onclick={() => appendOrgAffiliation(affiliation.orgDocId, true)} disabled={running || creatingOrganization}>{text("c3_1252_contacts_0102", "补录历史")}</button>
                                                <button type="button" class="b3-button b3-button--text" aria-label={`移除这条${organizationName(affiliation.orgDocId)}`} onclick={() => requestRemoveOrgAffiliation(index)} disabled={running || creatingOrganization || removingOrganization !== "" || removingOrgEntryKey !== null}>{text("c3_1252_contacts_0198", "移除这条")}</button>
                                            </div>
                                            <div class="lvct-form__grid">
                                            <label class="lvct-form__item"><span>{text("c3_1252_contacts_0080", "归属分类")}</span><select class="b3-select fn__block" value={affiliation.orgAffiliationKind} onchange={(event) => patchOrgAffiliation(index, { orgAffiliationKind: event.currentTarget.value as ContactOrgAffiliationDraft["orgAffiliationKind"] })} disabled={running || !affiliation.orgDocId}>
                                                <option value="work">{text("c3_1252_contacts_0081", "工作单位")}</option><option value="education">{text("c3_1252_contacts_0082", "学校")}</option><option value="family">{text("c3_1252_contacts_0083", "家庭")}</option><option value="unspecified">{text("c3_1252_contacts_0084", "其他组织")}</option>
                                            </select></label>
                                            <label class="lvct-form__item"><span>{text("c3_1252_contacts_0085", "当前状态")}</span><select class="b3-select fn__block" value={affiliation.orgStatus} onchange={(event) => changeOrgStatus(index, event.currentTarget.value as ContactOrgAffiliationDraft["orgStatus"])} disabled={running || !affiliation.orgDocId}>
                                                <option value="active" disabled={Boolean(orgCandidates.find((org) => org.docId === affiliation.orgDocId)?.archived)}>{text("c3_1252_contacts_0086", "当前归属")}</option><option value="former">{text("c3_1252_contacts_0087", "已离开/毕业")}</option>
                                            </select></label>
                                            </div>
                                            <details class="lvct-add-person__org-more" data-entry-id={orgAffiliationKeys[index]} open={expandedOrgDetails[orgAffiliationKeys[index]] === true} ontoggle={(event) => { if (event.currentTarget.isConnected) expandedOrgDetails = { ...expandedOrgDetails, [Number(event.currentTarget.dataset.entryId)]: event.currentTarget.open }; }}>
                                                <summary>{text("c3_1252_contacts_0088", "更多设置")}{filledOrgDetails(affiliation) ? ` · 已填写 ${filledOrgDetails(affiliation)} 项` : "（可选）"}</summary>
                                                <div class="lvct-form__grid">
                                            <label class="lvct-form__item"><span>{text("c3_1252_contacts_0093", "自定义状态")}</span><input class="b3-text-field fn__block" maxlength="40" value={affiliation.orgStatusLabel} oninput={(event) => patchOrgAffiliation(index, { orgStatusLabel: event.currentTarget.value })} disabled={running || !affiliation.orgDocId} placeholder="例如：实习、兼职、休学" /></label>
                                            <label class="lvct-form__item"><span>{text("c3_1252_contacts_0089", "部门/院系")}</span><input class="b3-text-field fn__block" value={affiliation.orgDepartment} oninput={(event) => patchOrgAffiliation(index, { orgDepartment: event.currentTarget.value })} disabled={running || !affiliation.orgDocId} /></label>
                                            <label class="lvct-form__item"><span>{text("c3_1252_contacts_0090", "职位/身份")}</span><input class="b3-text-field fn__block" value={affiliation.orgTitle} oninput={(event) => patchOrgAffiliation(index, { orgTitle: event.currentTarget.value })} disabled={running || !affiliation.orgDocId} /></label>
                                            <label class="lvct-form__item"><span>{text("c3_1252_contacts_0091", "开始日期")}</span><input class="b3-text-field fn__block" type="date" value={affiliation.orgJoinedOn} oninput={(event) => patchOrgAffiliation(index, { orgJoinedOn: event.currentTarget.value })} disabled={running || !affiliation.orgDocId} /></label>
                                            <label class="lvct-form__item"><span>{text("c3_1252_contacts_0092", "结束日期")}</span><input class="b3-text-field fn__block" type="date" value={affiliation.orgLeftOn} oninput={(event) => patchOrgAffiliation(index, { orgLeftOn: event.currentTarget.value })} disabled={running || !affiliation.orgDocId || affiliation.orgStatus === "active"} /></label>
                                            <label class="lvct-form__item"><span>{text("c3_1252_contacts_0094", "成员备注")}</span><input class="b3-text-field fn__block" maxlength="240" value={affiliation.orgNote ?? ""} oninput={(event) => patchOrgAffiliation(index, { orgNote: event.currentTarget.value })} disabled={running || !affiliation.orgDocId} placeholder="仅记录这段组织经历" /></label>
                                                </div>
                                            </details>
                                            {#if orgCandidates.find((org) => org.docId === affiliation.orgDocId)?.archived}<p class="ft__smaller ft__on-surface">{text("c3_1252_contacts_0199", "组织已归档，只能登记为离开或毕业的历史经历。")}</p>{/if}
                                        </div>
                                    {/each}
                                    {#if !extraLoading}
                                        <span class="lvct-form__hint">{orgCandidates.length === 0 ? "暂无可选组织。" : "每段组织经历独立保留；同一组织可补录多段历史。"}<button type="button" class="b3-button b3-button--text lvct-form__inline-action" onclick={() => void reloadOrgCandidates()} disabled={running || creatingOrganization}>{text("c3_1252_contacts_0200", "重新读取")}</button></span>
                                    {/if}
                                    {#if extraError}<p class="lvct-form__error" role="alert">{text("c3_1252_contacts_0201", "组织读取失败：")}{extraError} <button type="button" class="b3-button b3-button--text" onclick={() => void openExtended()}>{text("c3_1252_contacts_0202", "重试")}</button></p>{/if}
                                </div>
                            {/if}
                        {/if}
                    </div>
                    <div class="lvct-add-person__group" role="group" aria-label={text("c3_1254_contacts_groupCareer", "职业与特长")}>
                        <b class="lvct-add-person__group-title">{text("c3_1254_contacts_groupCareer", "职业与特长")}</b>
                        <label class="lvct-form__item">
                            <span>{text("formOccupations", "职业／技能专长（选填，与单位解耦）")}</span>
                            <input class="b3-text-field fn__block" type="text" maxlength="600" bind:value={occupationsText} disabled={running} placeholder={text("formOccupationsPlaceholder", "如：产品经理、设计师、自由摄影")} />
                            <small class="lvct-form__hint">{text("formOccupationsHint", "没单位也能单独填；可标主/兼/会/熟练/精通，详情可再调整。")}</small>
                        </label>
                    </div>
                    <div class="lvct-add-person__group" role="group" aria-label={text("c3_1254_contacts_groupBirthdayRegion", "生日、地区与网站")}>
                        <b class="lvct-add-person__group-title">{text("c3_1254_contacts_groupBirthdayRegion", "生日、地区与网站")}</b>
                        <div class="lvct-form__grid">
                            <div class="lvct-form__item">
                                <span>{text("formBirthday", "生日")}</span>
                                <BirthdayField label={text("formBirthday", "生日")} value={draft.birthday} isLunar={draft.isLunar} lunarLeap={Boolean(draft.lunarLeap)} disabled={baseFieldsLocked} onValueChange={(value) => (draft.birthday = value)} onModeChange={(isLunar) => (draft.isLunar = isLunar)} onLeapChange={(lunarLeap) => (draft.lunarLeap = lunarLeap)} />
                            </div>
                            <label class="lvct-form__item">
                                <span>{text("formWebsite", "网站")}</span>
                                <input class="b3-text-field fn__block" type="url" bind:value={draft.website} placeholder="https://" disabled={baseFieldsLocked} />
                            </label>
                        </div>
                        <RegionPicker kind="resident" label="常住地（同城匹配依据）" value={residentLocation} people={regionUsagePeople} disabled={running} {i18n} onChange={(next) => (residentLocation = next)} />
                        <small class="lvct-form__hint">{text("formResidentHint", "同城匹配/筛选只以常住地为准；不选时不会从详细地址猜城市。")}</small>
                        <RegionPicker kind="hometown" label="籍贯 / 老家（用于同乡人脉）" value={hometownLocation} people={regionUsagePeople} disabled={running} {i18n} onChange={(next) => (hometownLocation = next)} />
                        <label class="lvct-form__item"><span>{text("formDetailedAddress", "详细地址（街道 / 门牌，选填）")}</span><input class="b3-text-field fn__block" type="text" maxlength="200" bind:value={detailedAddress} oninput={handleAddressInput} disabled={running} placeholder={text("formDetailedAddressPlaceholder", "可直接录入详细街道/门牌，保存后与详情页地址渠道同源")} /><small class="lvct-form__hint">{text("formDetailedAddressHint", "仅作地址文本与导航；不覆盖常住地，不用于猜城市。")}</small></label>
                        <AmapAddressAssist
                            {i18n}
                            enabled={amapEnabled}
                            city={residentLocation?.cityName ?? ""}
                            disabled={running}
                            onPick={handleAmapAddressPick}
                        />
                    </div>
                    <div class="lvct-add-person__group" role="group" aria-label={text("c3_1254_contacts_groupRelation", "关系与称呼")}>
                        <b class="lvct-add-person__group-title">{text("c3_1254_contacts_groupRelation", "关系与称呼")}</b>
                        <label class="lvct-form__item"><span>{text("formRelationLabel", "与我的关系")}</span><input class="b3-text-field fn__block" maxlength="1600" bind:value={relationshipLabels} disabled={running} placeholder={text("formRelationPlaceholder", "例如：同事、朋友、校友；多个用顿号分隔")} /><small class="lvct-form__hint">{text("formRelationHint", "相对于“我”的关系标签；需先指定“我”的档案，不填写无需设置。")}{#if onCreateSelfProfile}<button type="button" class="b3-button b3-button--text lvct-form__inline-action" onclick={() => void openSelfSetup()} disabled={running || selfSetupBusy}>{text("formSetSelfProfile", "设置本人档案")}</button>{/if}</small></label>
                        <label class="lvct-form__item"><span>{text("formAliasesLabel", "其他叫法（别名）")}</span><input class="b3-text-field fn__block" maxlength="80" bind:value={aliases} disabled={running} placeholder={text("formAliasesPlaceholder", "小名、英文名、张老师；顿号分隔")} /><small class="lvct-form__hint">{text("formAliasesHint", "用于识别与搜索；勿填“王总”泛称；区别于关系。")}</small></label>
                    </div>
                    <div class="lvct-add-person__group" role="group" aria-label={text("c3_1254_contacts_groupTags", "标签")}>
                        <b class="lvct-add-person__group-title">{text("c3_1254_contacts_groupTags", "标签")}</b>
                        <label class="lvct-form__item">
                            <span>{text("formTagsLabel", "标签（空格/逗号分隔）")}</span>
                            <input class="b3-text-field fn__block" type="text" bind:value={tagsText} disabled={baseFieldsLocked} placeholder={text("formTagsPlaceholder", "球友 重点")} />
                            <small class="lvct-form__hint">{text("formTagsHint", "宏观分类（行业/兴趣/来源）；职业技能请填上一栏。")}</small>
                        </label>
                    </div>
                </div>
            {/if}
        </section>
    {/if}
    {#if createdPerson}<p class="lvct-form__hint" role="status">{text("c3_1252_contacts_0203", "联系人已创建，仅继续保存补充资料；基础资料请完成后编辑。")}</p>{/if}

    {#if currentPreview && !creationRequest}
        <fieldset class="lvct-form__fields" disabled={running}>
            <legend>{text("contactSameNameReview", "同名候选，请核对人物身份")}</legend>
            {#each currentPreview.existing as person (person.docId)}
                <div class="ft__smaller">
                    {person.name} · {person.phone || person.email || person.group || "—"}
                    <details class="ft__smaller">
                        <summary>{text("wb2_techDetails", "技术详情")}</summary>
                        <span>{person.docId} · {person.itemId}</span>
                    </details>
                </div>
            {/each}
            {#each currentPreview.unbound as doc (doc.docId)}
                <label class="lvct-form__item lvct-form__item--inline">
                    <input type="radio" name="lvct-contact-choice" value={doc.docId} bind:group={creationChoice} />
                    <span>
                        {text("contactReuseDocument", "收编这个文档")}：{doc.hpath}
                        <details class="ft__smaller">
                            <summary>{text("wb2_techDetails", "技术详情")}</summary>
                            <small>{doc.docId}</small>
                        </details>
                    </span>
                </label>
            {/each}
            <label class="lvct-form__item lvct-form__item--inline">
                <input type="radio" name="lvct-contact-choice" value="new" bind:group={creationChoice} />
                <span>{text("contactCreateDistinct", "这是另一个同名的人，创建独立人物文档")}</span>
            </label>
        </fieldset>
    {/if}

    {#if creationRequest}
        <div class="ft__smaller" role="status">{text("contactCheckpointFrozen", "已保留原请求，资料暂时锁定；继续将先核实原文档和绑定行。")}
            <details class="ft__smaller">
                <summary>{text("wb2_techDetails", "技术详情")}</summary>
                <span>{creationRequest.checkpoint.requestId}{creationRequest.checkpoint.docId ? ` · ${creationRequest.checkpoint.docId}` : ""}</span>
            </details>
        </div>
    {/if}

        {#if errorText}
            <!-- D-35：读屏即时播报（role=alert），focus 落到错误块便于键盘继续操作 -->
            <div id="lvct-contact-error" class="lvct-form__error" role="alert" tabindex="-1" bind:this={errorEl}>{errorText}</div>
        {/if}
        {#if selfSetupOpen}
            <section class="lvct-form__optional-body" aria-label="设置本人档案" aria-busy={selfSetupBusy}>
                <b>{text("c3_1252_contacts_0205", "设置本人档案")}</b>
                <p class="lvct-form__hint">{text("c3_1252_contacts_0206", "设置完成后会回到这里；当前联系人及补充资料草稿会保留。")}</p>
                {#if onCreateSelfProfile}
                    <button type="button" class="b3-button b3-button--outline" disabled={selfSetupBusy} onclick={() => void createSelfProfileFromContact()}>
                        {selfSetupBusy ? "处理中…" : "创建本人档案「我自己」"}
                    </button>
                {/if}
                {#if onLoadSelfCandidates && selfCandidates.length > 0}
                    <label class="lvct-form__item">
                        <span>{text("c3_1252_contacts_0207", "或指定一位已有联系人")}</span>
                        <select class="b3-select fn__block" bind:value={selfCandidateItemId} disabled={selfSetupBusy || !!selfPreview}>
                            <option value="">{text("c3_1252_contacts_0208", "选择联系人…")}</option>
                            {#each selfCandidates as candidate (candidate.itemId)}<option value={candidate.itemId}>{candidate.name}{candidate.phone ? ` · ${candidate.phone}` : ""}</option>{/each}
                        </select>
                    </label>
                    {#if !selfPreview}
                        <button type="button" class="b3-button b3-button--outline" disabled={selfSetupBusy || !selfCandidateItemId || !onPreviewSelfIdentityChange} onclick={() => void previewSelfCandidate()}>
                            {selfSetupBusy ? "核对中…" : "预览指定本人"}
                        </button>
                    {/if}
                {:else if onLoadSelfCandidates && !selfSetupBusy}
                    <p class="lvct-form__hint">{text("c3_1252_contacts_0209", "暂无可指定的现有联系人，可以创建「我自己」档案。")}</p>
                {/if}
                {#if selfPreview}
                    <div class="lvct-form__optional-body" role="region" aria-label="本人身份影响预览">
                        <p>{selfPreview.previousName} → {selfPreview.target?.name ?? "未指定本人"}</p>
                        <p>{text("c3_1252_contacts_0210", "普通联系人统计：")}{selfPreview.ordinaryBefore} → {selfPreview.ordinaryAfter}</p>
                        <p class="lvct-form__hint">{text("c3_1252_contacts_0211", "首页行动和统计、图谱默认中心将随本人变化；原人物资料与历史记录保留。")}</p>
                        <button type="button" class="b3-button" disabled={selfSetupBusy} onclick={() => void confirmSelfCandidate()}>{selfSetupBusy ? "保存中…" : "确认指定本人"}</button>
                        <button type="button" class="b3-button b3-button--text" disabled={selfSetupBusy} onclick={() => (selfPreview = null)}>{text("c3_1252_contacts_0212", "取消预览")}</button>
                    </div>
                {/if}
                {#if selfSetupError}<p class="lvct-form__error" role="alert">{selfSetupError}</p>{/if}
            </section>
        {/if}
        {#if selfSetupNotice}<p class="lvct-form__hint" role="status">{selfSetupNotice}</p>{/if}

    <div class="lvct-form__actions">
        <button class="b3-button b3-button--cancel" onclick={() => guardedClose(onClose)} disabled={running}>{text("formCancel", "取消")}</button>
        <button
            type="button"
            class="b3-button b3-button--outline lvct-add-person__save-detail-btn"
            onclick={() => void submit(true)}
            disabled={running || creatingOrganization || extraLoading || Boolean(removingOrganization) || removingOrgEntryKey !== null || !groupValid || !!currentPreview && !creationRequest && !creationChoice}
            title={text("formCreateAndEditTip", "保存联系人并立即打开完整档案详情页补充资料与个人备注")}
        >
            {running ? text("formCreating", "创建中…") : text("formCreateAndEdit", "保存并完善档案")}
        </button>
        <button class="b3-button b3-button--primary" onclick={() => void submit(false)} disabled={running || creatingOrganization || extraLoading || Boolean(removingOrganization) || removingOrgEntryKey !== null || !groupValid || !!currentPreview && !creationRequest && !creationChoice}>
            {running ? text("formCreating", "创建中…") : createdPerson ? "继续保存补充资料" : creationRequest ? text("contactContinueCreation", "核实并继续原请求") : text("formCreate", "创建联系人")}
        </button>
    </div>
    <p class="ft__smaller ft__on-surface lvct-form__hint">
        {text("formCreateHint", "将在人脉笔记本中创建「{name}」文档并建立档案卡片；同名候选须核对后选择具体文档或独立人物。", { name: draft.name || "…" })} · Ctrl/⌘+Enter
    </p>
</div>

{#if quickFillOpen}
    <QuickFillDialog
        {i18n}
        existing={{ name: draft.name, phone: draft.phone, email: draft.email, wechat: draft.wechat, website: draft.website, birthday: draft.birthday, isLunar: draft.isLunar, group: draft.group, tags: tagsText.split(/[，,、\s]+/).filter(Boolean) }}
        onApply={applyQuickFill}
        onClose={() => (quickFillOpen = false)}
    />
{/if}

<style>
    .lvct-add-person__org-selector { margin-top: 8px; }
    .lvct-add-person__org-draft {
        min-width: 0;
        margin: 12px 0;
        padding: 12px;
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 12px);
        box-shadow: 0 1px 3px rgba(28, 24, 21, 0.02);
    }
    .lvct-add-person__org-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
    .lvct-add-person__org-head strong { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .lvct-add-person__org-head button { flex-shrink: 0; }
    .lvct-add-person__org-head button[aria-label^="移除这条"] {
        opacity: 0.6;
        transition: opacity var(--lvct-dur-fast) var(--lvct-ease);
    }
    .lvct-add-person__org-head button[aria-label^="移除这条"]:hover,
    .lvct-add-person__org-head button[aria-label^="移除这条"]:focus-visible {
        opacity: 1;
    }
    @media (hover: none) {
        .lvct-add-person__org-head button[aria-label^="移除这条"] {
            opacity: 1;
        }
    }
    .lvct-add-person__org-more { border-top: 1px solid var(--lvct-border-subtle); padding-top: 8px; }
    .lvct-add-person__org-more summary { cursor: pointer; color: var(--lvct-text-2); padding: 8px 0; }
    .lvct-add-person__org-more[open] summary { margin-bottom: 8px; }
    .lvct-add-person__org-confirm {
        padding: 12px;
        margin-top: 8px;
        border: 1px solid var(--lvct-accent);
        border-radius: var(--lvct-r-card, 12px);
        background: var(--lvct-bg-surface);
    }
    .lvct-add-person__org-draft :global(.lvct-form__grid) { margin-bottom: 8px; }
    .lvct-add-person__group {
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-width: 0;
        margin-top: 10px;
        padding-top: 10px;
        border-top: 1px solid var(--lvct-border-subtle, var(--b3-border-color, #e5e5e5));
    }
    .lvct-add-person__group-title { font-size: 13px; font-weight: 600; color: var(--lvct-text-1, var(--b3-theme-on-background, #222)); }
    .lvct-add-person__more-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 4px 10px;
        min-width: 0;
    }
    .lvct-add-person__more-head .lvct-form__optional-toggle {
        flex: 1 1 auto;
        width: auto;
        min-height: 44px;
        justify-content: flex-start;
        text-align: left;
    }
    .lvct-add-person__more-summary {
        flex: 0 1 auto;
        min-width: 0;
        text-align: right;
        overflow-wrap: anywhere;
    }
    .lvct-add-person__note textarea { min-height: 64px; resize: vertical; }
</style>
