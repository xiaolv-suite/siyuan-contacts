<script lang="ts">
    import { isImeComposing } from "../../libs/core/lv-ime";
    /** 编辑资料：全字段更新（空值清空对应单元格） */
    import { retryContactFields, updateContactFields } from "../../services/contacts";
    import type { ContactWriteReport, WritableContactField } from "../../domain/contact-write.ts";
    import { changedContactWriteFields } from "../../domain/contact-write.ts";
    import { validateDraft, type ContactDraft, type ContactSummary } from "../../domain/person";
    import type { ContactsSettings } from "../../domain/model";
    import { isValidMembershipPeriod, isValidOrgStatusLabel, isValidOrgMembershipNote, orgMembershipStatusLabel } from "../../domain/org-membership";
    import type { OrgAffiliationKind, OrgMembership, OrgMembershipPatch, OrgMembershipStatus } from "../../domain/org-membership";
    import type { OrgMembershipWriteReport } from "../../services/org-member-writes";
    import OrgMultiSelect from "../org/OrgMultiSelect.svelte";
    import OrgComboBox from "../org/OrgComboBox.svelte";
    import LightweightOrgMetaFields from "../org/LightweightOrgMetaFields.svelte";
    import { newLightweightAffiliationId, type LightweightAffiliation } from "../../domain/lightweight-org";
    import OrgMembershipResult from "../org/OrgMembershipResult.svelte";
    import type { RelationshipLabelEditorState } from "../../services/people-profiles";
    import { checkCloseGuardItem, useCloseGuard } from "../close-guard";
    import { translateText } from "../../domain/translation";
    import { confirmDialog } from "../../libs/confirm-dialog";
    import QuickFillDialog from "./QuickFillDialog.svelte";
    import GroupField from "./GroupField.svelte";
    import BirthdayField from "./BirthdayField.svelte";
    import RegionPicker from "./RegionPicker.svelte";
    import AmapAddressAssist from "./AmapAddressAssist.svelte";
    import { extractLocationsFromPerson, type Person } from "../../domain/region";
    import { phoneValuesFromChannels, splitPhoneInput, upsertAddressChannel, upsertPhoneChannels, type ContactChannel } from "../../domain/person-channels";
    import { addressEditBoundToResident, applyAmapTipToLocation, channelPreciseCoords, clearPreciseCoordsOnManualEdit, residentCoordsNeedClearOnAddressEdit, withoutPreciseCoords, type AmapTipHit } from "../../domain/amap-search";
    import type { ContactLocation, ContactLocations } from "../../domain/china-regions";
    import { ClipboardPaste, Sparkles } from "@lucide/svelte";
    import NoteFactExtractor from "./NoteFactExtractor.svelte";
    import { mergeFactsWithoutDuplicates } from "../../domain/note-fact-extract";
    import type { PersonFactItem } from "../../domain/doc-section";
    import { inferPersonaTags } from "../../domain/tag-inference.ts";
    import { onDestroy, onMount, tick, untrack } from "svelte";
    import { requestErrorMessage } from "../../shared/error-presenter";

    let {
        settings,
        i18n,
        availableGroups = [],
        people = [],
        person,
        initialPatch,
        onLoadRelationshipLabels,
        onSaveRelationshipLabels,
        onLoadOrgMemberships,
        onLoadOrgCandidates,
        onCreateOrganization,
        onAddOrgMembership,
        onUpdateOrgMembership,
        onRemoveOrgMembership,
        onLoadLocations,
        onSaveLocations,
        onLoadChannels,
        onSaveChannels,
        amapEnabled = false,
        onLoadLightweightOrgs,
        onSaveLightweightOrgs,
        onLoadPersonNote,
        onSavePersonNote,
        onLoadPersonFacts,
        onSavePersonFacts,
        onUpdatePersonFacts,
        onLoadPeople,
        hostCloseChannel,
        onSaved,
        onClose,
    }: {
        settings: ContactsSettings;
        i18n?: Readonly<Record<string, string>>;
        /** 当前名册中已使用的自定义分组；用于选择已有分组选项。 */
        availableGroups?: readonly string[];
        /** 现有联系人列表（用于计算高频常住地/老家置顶）。 */
        people?: readonly Person[];
        person: ContactSummary;
        /** 识别结果仅预填草稿；person 始终保留打开时已保存的原人物。 */
        initialPatch?: Partial<ContactDraft>;
        /** B12：编辑弹窗内可直接补充关系称谓及工作/学校归属。 */
        onLoadRelationshipLabels?: (personDocId: string) => Promise<RelationshipLabelEditorState>;
        onSaveRelationshipLabels?: (personDocId: string, selfDocId: string, labels: string[], expected: import("../../domain/person-relationship-labels").PersonRelationshipLabels | null) => Promise<import("../../domain/person-relationship-labels").PersonRelationshipLabels>;
        onLoadOrgMemberships?: (personDocId: string) => Promise<import("../../services/org").PersonOrgMembershipView[]>;
        onLoadOrgCandidates?: () => Promise<ReadonlyArray<{ docId: string; name: string; archived?: boolean }>>;
        onCreateOrganization?: (initialName?: string) => void | { docId: string; name: string } | Promise<void | { docId: string; name: string }>;
        onAddOrgMembership?: (personDocId: string, orgDocId: string, extra?: { department?: string; title?: string; joinedOn?: string; leftOn?: string; status?: OrgMembershipStatus; statusLabel?: string; affiliationKind?: OrgAffiliationKind; note?: string }) => Promise<unknown>;
        onUpdateOrgMembership?: (membershipId: string, patch: OrgMembershipPatch, expected?: OrgMembership) => Promise<unknown>;
        onRemoveOrgMembership?: (membershipId: string, expected?: OrgMembership) => Promise<unknown>;
        onLoadLocations?: (personDocId: string) => Promise<ContactLocations>;
        onSaveLocations?: (personDocId: string, locations: ContactLocations) => Promise<void>;
        onLoadChannels?: (personDocId: string) => Promise<import("../../domain/person-channels").ContactChannel[]>;
        onSaveChannels?: (personDocId: string, channels: import("../../domain/person-channels").ContactChannel[]) => Promise<void>;
        /** Phase 2B：地址搜索补全开关（默认 false = 零外网请求）；Key 从本机 localStorage 读取 */
        amapEnabled?: boolean;
        onLoadLightweightOrgs?: (personDocId: string) => Promise<LightweightAffiliation[]>;
        onSaveLightweightOrgs?: (personDocId: string, items: readonly LightweightAffiliation[]) => Promise<LightweightAffiliation[]>;
        /** 编辑资料核心区「备注」与完整档案个人备注同源（人物文档独立备注块）。 */
        onLoadPersonNote?: (personDocId: string) => Promise<string>;
        onSavePersonNote?: (personDocId: string, note: string, expected?: string) => Promise<string>;
        /** topic#195 ④：备注提炼要点的读取 / 原子更新 / 兜底保存链路。 */
        onLoadPersonFacts?: (personDocId: string) => Promise<PersonFactItem[]>;
        onSavePersonFacts?: (personDocId: string, items: readonly PersonFactItem[]) => Promise<void>;
        onUpdatePersonFacts?: (
            personDocId: string,
            mutator: (current: readonly PersonFactItem[]) => readonly PersonFactItem[] | Promise<readonly PersonFactItem[]>,
        ) => Promise<readonly PersonFactItem[]>;
        onLoadPeople?: () => Promise<readonly Person[]>;
        /** D-40：libs/dialog 注入的宿主关闭通道（X/Esc/遮罩经守卫路由）；缺省保持宿主原行为 */
        hostCloseChannel?: { request?: (close: () => void) => void; check?: () => Promise<boolean> };
        onSaved: () => void;
        onClose: () => void;
    } = $props();
    const text = $derived.by(() => (key: string, fallback: string, values?: Record<string, string | number>) => translateText(i18n, key, fallback, values));

    // 已保存基线与识别预填分开；编辑草稿不随父层刷新而变化。
    const openedPhoneValues = untrack(() => phoneValuesFromChannels(person.channels, person.phone));
    const openedPhoneText = untrack(() => openedPhoneValues.join("、") || person.phone);
    const openedDraft: ContactDraft = untrack(() => ({
        name: person.name,
        phone: openedPhoneText,
        email: person.email,
        wechat: person.wechat,
        website: person.website,
        birthday: person.birthday,
        isLunar: person.isLunar,
        lunarLeap: Boolean(person.lunarLeap),
        group: person.group,
        tags: [...person.tags],
    }));
    let baseSnapshot: ContactDraft = $state({ ...openedDraft, tags: [...openedDraft.tags] });
    let basePhoneValues: string[] = $state<string[]>(untrack(() => [...openedPhoneValues]));
    let draft: ContactDraft = $state(untrack(() => ({ ...openedDraft, ...initialPatch,
        tags: [...(initialPatch?.tags ?? openedDraft.tags)],
    })));
    let tagsText: string = $state(untrack(() => draft.tags.join(" ")));
    const noteSupported = untrack(() => typeof onLoadPersonNote === "function" && typeof onSavePersonNote === "function");
    const noteFactExtractSupported = untrack(() => typeof onUpdatePersonFacts === "function" || (typeof onSavePersonFacts === "function" && typeof onLoadPersonFacts === "function"));
    let noteExtractBusy = $state(false);
    let noteDraft = $state("");
    let noteSaved = $state("");
    let noteLoaded = $state(false);
    let noteLoading = $state(false);
    let noteLoadFailed = $state(false);
    let noteError = $state("");
    let noteRevision = 0;
    let noteRequest = 0;
    let noteLoadTask: Promise<void> | null = null;
    const noteDirty = $derived.by(() => noteSupported && noteDraft.replace(/\r\n?/g, "\n").trim() !== noteSaved);
    let running: boolean = $state(false);
    let groupValid = $state(true);
    let errorText: string = $state("");
    type ValidationField = "name" | "email" | "birthday";
    type ValidationIssue = { field: ValidationField; message: string };
    let fieldErrors: Partial<Record<ValidationField, string>> = $state({});
    let validationFocusField: ValidationField | null = $state(null);
    let emailInput: HTMLInputElement | undefined = $state();
    let birthdayField: HTMLElement | undefined = $state();
    let failedFields: WritableContactField[] = $state([]);
    let pending: { draft: ContactDraft; report: ContactWriteReport } | undefined;
    const target = untrack(() => ({ docId: person.docId, itemId: person.itemId }));
    const writeSettings = untrack(() => ({ ...settings, fieldMap: { ...settings.fieldMap } }));
    let alive = true;
    let phoneInput: HTMLInputElement | undefined = $state();
    function prefersTouchNoAutoFocus(): boolean {
        if (typeof window === "undefined") return false;
        return window.innerWidth <= 680 || window.matchMedia?.("(pointer: coarse)")?.matches === true;
    }
    onDestroy(() => { alive = false; });
    function normalizePersonNoteValue(value: unknown): string {
        return String(value ?? "").replace(/\r\n?/g, "\n").trim();
    }
    async function loadPersonNoteState(): Promise<void> {
        if (!noteSupported || !alive) return;
        const loader = onLoadPersonNote;
        if (!loader) return;
        const request = ++noteRequest;
        const startRevision = noteRevision;
        noteLoading = true;
        noteError = "";
        try {
            const loaded = normalizePersonNoteValue(await loader(person.docId));
            if (!alive || request !== noteRequest) return;
            noteSaved = loaded;
            if (noteRevision === startRevision) noteDraft = loaded;
            noteLoaded = true;
            noteLoadFailed = false;
        } catch (error) {
            if (!alive || request !== noteRequest) return;
            noteLoaded = false;
            noteLoadFailed = true;
            noteError = requestErrorMessage(error);
        } finally {
            if (alive && request === noteRequest) noteLoading = false;
        }
    }
    function startPersonNoteLoad(): Promise<void> {
        noteLoadTask = loadPersonNoteState();
        return noteLoadTask;
    }
    async function savePersonNoteDraft(): Promise<void> {
        if (!noteSupported || !noteDirty) return;
        if (noteLoading && noteLoadTask) await noteLoadTask;
        if (!alive) throw new Error("编辑窗口已关闭，未发送新写入");
        if (noteLoadFailed || !noteLoaded) {
            throw new Error(text("c3_1254_contacts_noteLoadFailed", "备注读取失败，已暂停编辑备注，避免覆盖原文；请重试读取。"));
        }
        const saver = onSavePersonNote;
        if (!saver) return;
        noteError = "";
        try {
            const saved = normalizePersonNoteValue(await saver(person.docId, noteDraft, noteSaved));
            if (!alive) return;
            noteSaved = saved;
            noteDraft = saved;
            onSaved();
        } catch (error) {
            if (alive) noteError = requestErrorMessage(error);
            throw error;
        }
    }
    /** topic#195 ④：确认后只把勾选要点写入偏好要点；优先走文档锁内原子更新，保留既有事实并去重。 */
    async function commitNoteExtractedFacts(selected: readonly PersonFactItem[]): Promise<void> {
        if (!alive) throw new Error(text("c3_1255_contacts_noteExtractClosed", "编辑窗口已关闭，未发送新写入"));
        if (typeof onUpdatePersonFacts === "function") {
            await onUpdatePersonFacts(person.docId, (current) => mergeFactsWithoutDuplicates(current, selected));
        } else if (typeof onSavePersonFacts === "function" && typeof onLoadPersonFacts === "function") {
            const current = await onLoadPersonFacts(person.docId);
            await onSavePersonFacts(person.docId, mergeFactsWithoutDuplicates(current, selected));
        } else {
            throw new Error(text("c3_1255_contacts_noteExtractUnsupported", "当前环境暂不支持保存提炼要点"));
        }
        if (alive) onSaved();
    }

    const initialLocs = untrack(() => (typeof extractLocationsFromPerson === "function" ? extractLocationsFromPerson(person) : {}));
    let baseLocationsSnapshot: ContactLocations = $state(initialLocs);
    let residentDraft = $state<ContactLocation | undefined>(initialLocs.resident);
    let hometownDraft = $state<ContactLocation | undefined>(initialLocs.hometown);
    // Phase 2B：详细地址与详情页「主地址渠道」同源（优先 isPrimary，其次第一条）
    const addressChannelOf = (channels: ContactChannel[] | undefined): ContactChannel | undefined =>
        channels?.find((channel) => channel.type === "address" && channel.isPrimary)
        ?? channels?.find((channel) => channel.type === "address");
    const addressChannelValue = (channels: ContactChannel[] | undefined): string =>
        addressChannelOf(channels)?.value?.trim() ?? "";
    const initialAddress = untrack(() => addressChannelValue(person.channels));
    let addressDraft = $state(initialAddress);
    let baseAddressSnapshot = $state(initialAddress);
    let channelsSnapshot = $state<ContactChannel[]>(untrack(() => (person.channels ? [...person.channels] : [])));
    let channelsReadFailed = $state(false);
    let locationsReadFailed = $state(false);
    let pickedAddress = $state("");
    let addressPickedLocation = $state<ContactLocation | undefined>(undefined);
    let residentPicked = $state(false);
    const primaryAddressChannel = $derived.by(() => addressChannelOf(channelsSnapshot));
    const multipleAddressChannels = $derived.by(
        () => channelsSnapshot.filter((channel) => channel.type === "address").length > 1,
    );
    let loadedPeople = $state<readonly Person[]>([]);
    const regionUsagePeople = $derived.by(() => (people.length > 0 ? people : (loadedPeople.length > 0 ? loadedPeople : [person])));
    if (typeof onMount === "function") {
        onMount(() => {
            if (people.length === 0 && onLoadPeople) {
                void onLoadPeople().then((list) => {
                    if (alive && Array.isArray(list)) loadedPeople = list;
                }).catch(() => {});
            }
        });
    }
    const locationsDirty = $derived.by(() => {
        const next: ContactLocations = {
            ...(residentDraft ? { resident: residentDraft } : {}),
            ...(hometownDraft ? { hometown: hometownDraft } : {}),
            ...(baseLocationsSnapshot.mapPrimaryRole ? { mapPrimaryRole: baseLocationsSnapshot.mapPrimaryRole } : {}),
        };
        return JSON.stringify(next) !== JSON.stringify(baseLocationsSnapshot);
    });
    const addressDirty = $derived.by(() => addressDraft.trim() !== baseAddressSnapshot.trim());
    const phoneChannelsDirty = $derived.by(() => JSON.stringify(splitPhoneInput(draft.phone)) !== JSON.stringify(basePhoneValues));
    const residentNeedsCoordClear = $derived.by(() => {
        const primaryBound = addressEditBoundToResident(
            Boolean(primaryAddressChannel?.isPrimary),
            residentDraft,
            baseAddressSnapshot,
        );
        return primaryBound && residentCoordsNeedClearOnAddressEdit(addressDirty, residentDraft, addressPickedLocation);
    });
    const loadLocationsInit = untrack(() => ({ fn: onLoadLocations, docId: person.docId }));
    if (loadLocationsInit.fn) {
        void loadLocationsInit.fn(loadLocationsInit.docId).then((loaded) => {
            if (!alive || locationsDirty) return;
            const merged: ContactLocations = {
                ...(loaded.resident ?? initialLocs.resident ? { resident: loaded.resident ?? initialLocs.resident } : {}),
                ...(loaded.hometown ?? initialLocs.hometown ? { hometown: loaded.hometown ?? initialLocs.hometown } : {}),
                ...((loaded.mapPrimaryRole ?? initialLocs.mapPrimaryRole)
                    ? { mapPrimaryRole: loaded.mapPrimaryRole ?? initialLocs.mapPrimaryRole }
                    : {}),
            };
            baseLocationsSnapshot = merged;
            residentDraft = merged.resident;
            hometownDraft = merged.hometown;
            locationsReadFailed = false;
        }).catch(() => {
            if (alive) { locationsReadFailed = true; moreOpen = true; }
        });
    }
    const loadChannelsInit = untrack(() => ({ fn: onLoadChannels, docId: person.docId }));
    if (loadChannelsInit.fn) {
        void loadChannelsInit.fn(loadChannelsInit.docId).then((loaded) => {
            if (!alive || !Array.isArray(loaded)) return;
            channelsSnapshot = loaded;
            channelsReadFailed = false;
            if (!addressDirty) {
                const address = addressChannelValue(loaded);
                baseAddressSnapshot = address;
                addressDraft = address;
            }
            // 多电话：渠道是事实源；用户未手改电话框时回填全部号码，避免编辑时丢失其余号码。
            if (draft.phone === baseSnapshot.phone) {
                const values = phoneValuesFromChannels(loaded, person.phone);
                const phoneText = values.join("、") || person.phone;
                if (alive && draft.phone !== phoneText) draft.phone = phoneText;
                if (alive && baseSnapshot.phone !== phoneText) baseSnapshot = { ...baseSnapshot, phone: phoneText };
                basePhoneValues = values;
            }
        }).catch(() => {
            if (alive) { channelsReadFailed = true; moreOpen = true; }
        });
    }

    /** 高德选点：暂存为当前表单草稿；仅主地址或尚无 resident 时才同步 resident。 */
    function handleAmapAddressPick(hit: AmapTipHit) {
        const mergeResident = Boolean(primaryAddressChannel?.isPrimary) || !residentDraft;
        const merged = applyAmapTipToLocation(mergeResident ? residentDraft : undefined, hit, "resident");
        addressPickedLocation = merged;
        addressDraft = merged.rawText ?? "";
        pickedAddress = addressDraft;
        residentPicked = mergeResident;
        if (mergeResident) {
            residentDraft = merged;
        }
    }

    /** 手改/清空详细地址时立即清掉旧坐标；非主首地址手改不误清 resident。 */
    function handleAddressDraftInput(event: Event) {
        const next = (event.currentTarget as HTMLInputElement).value;
        const deviated = Boolean(pickedAddress) && next.trim() !== pickedAddress.trim();
        addressDraft = next;
        if (!deviated) return;
        addressPickedLocation = undefined;
        if (residentPicked) {
            residentDraft = clearPreciseCoordsOnManualEdit(residentDraft, pickedAddress, next);
        }
        residentPicked = false;
        pickedAddress = "";
    }
    // B12：编辑页面直接填写/选择组织归属与本人称谓。组织归属仍以 membership 为唯一事实源。
    // 资料区在首次挂载时先保持加载态，避免生命周期读取开始前短暂显示未初始化的输入框。
    let profileLoading = $state(true);
    let profileBusy = $state(false);
    let profileError = $state("");
    let profileMessage = $state("");
    let moreOpen = $state(false);
    let relationshipSnapshot = $state<RelationshipLabelEditorState | null>(null);
    let relationshipDraft = $state("");
    let orgCandidates = $state<ReadonlyArray<{ docId: string; name: string; archived?: boolean }>>([]);
    let orgMemberships = $state<import("../../services/org").PersonOrgMembershipView[]>([]);
    const initialLw = untrack(() => person.lightweightOrgs ?? []);
    let baseLightweightOrgs = $state<LightweightAffiliation[]>(initialLw);
    let quickUnitCompany = $state(initialLw[0]?.company ?? "");
    let quickUnitFormalDocId = $state("");
    let quickUnitDept = $state(initialLw[0]?.department ?? "");
    let quickUnitTitle = $state(initialLw[0]?.title ?? "");
    let quickUnitKind = $state<OrgAffiliationKind>(initialLw[0]?.kind ?? "work");
    const lightweightSupported = $derived.by(() => Boolean(onSaveLightweightOrgs || (onLoadOrgCandidates && onAddOrgMembership)));
    const lightweightDirty = $derived.by(() => {
        if (quickUnitFormalDocId) return true;
        const orig = baseLightweightOrgs[0];
        return quickUnitCompany.trim() !== (orig?.company ?? "")
            || quickUnitDept.trim() !== (orig?.department ?? "")
            || quickUnitTitle.trim() !== (orig?.title ?? "")
            || (Boolean(quickUnitCompany.trim()) && quickUnitKind !== (orig?.kind ?? "work"));
    });
    type OrgDraftInput = Pick<OrgMembership, "department" | "title" | "joinedOn" | "leftOn" | "status"> & {
        statusLabel: string; affiliationKind: OrgAffiliationKind; note: string;
    };
    type OrgDraft = OrgDraftInput & { orgDocId: string; name: string; archived: boolean; attempted?: OrgDraftInput;
        detailsOpen?: boolean; error?: string; errorField?: "joinedOn" | "leftOn" | "statusLabel" | "note" };
    let orgDrafts = $state<OrgDraft[]>([]);

    const currentTagsList = $derived.by(() => tagsText.split(/[，,、\s]+/).map((t) => t.trim()).filter(Boolean));
    const suggestedTags = $derived.by(() => (typeof inferPersonaTags === "function" ? inferPersonaTags({
        name: draft.name,
        workText: [
            ...orgDrafts.map((o) => `${o.name} ${o.department} ${o.title}`),
            relationshipDraft,
            draft.group,
        ].filter(Boolean).join(" "),
        existingTags: currentTagsList,
    }) : []));

    function appendSuggestedTag(tag: string): void {
        const clean = tag.trim();
        if (!clean) return;
        const currentList = currentTagsList;
        if (!currentList.includes(clean)) {
            tagsText = currentList.length > 0 ? `${tagsText.trim()} ${clean}` : clean;
        }
    }

    function applyAllSuggestedTags(): void {
        for (const stag of suggestedTags) {
            appendSuggestedTag(stag);
        }
    }
    let membershipReports = $state<OrgMembershipWriteReport[]>([]);
    let recoveredMemberships = $state<string[]>([]);
    let editingMembershipId = $state("");
    let editingMembershipSnapshot = $state<OrgMembership | null>(null);
    let editingAttemptedInput = $state<OrgDraftInput | null>(null);
    let editingOrgDepartment = $state("");
    let editingOrgTitle = $state("");
    let editingOrgJoinedOn = $state("");
    let editingOrgLeftOn = $state("");
    let editingOrgStatus = $state<OrgMembershipStatus>("active");
    let editingOrgStatusLabel = $state("");
    let editingOrgNote = $state("");
    let editingOrgKind = $state<OrgAffiliationKind>("unspecified");
    let creatingOrganization = $state(false);
    let profileSection: HTMLElement | undefined = $state();
    let removingOrgDocId = $state("");
    let removingMembershipId = $state<string | null>(null);
    let organizationRemovalPanel: HTMLElement | undefined = $state();
    function validateEditDraft(value: ContactDraft): ValidationIssue[] {
        const errors: ValidationIssue[] = [];
        if (!value.name.trim()) errors.push({ field: "name", message: "姓名不能为空" });
        if (value.email.trim() && !/^\S+@\S+\.\S+$/.test(value.email.trim())) errors.push({ field: "email", message: "邮箱格式不正确" });
        if (value.birthday.trim()) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(value.birthday.trim())) {
                errors.push({ field: "birthday", message: "生日日期格式不正确" });
            } else if (typeof validateDraft === "function") {
                const domainErrors = validateDraft(value, ["birthday", "isLunar", "lunarBirthday"]);
                for (const msg of domainErrors) {
                    errors.push({ field: "birthday", message: msg });
                }
            } else {
                const [year, month, day] = value.birthday.split("-").map(Number);
                const date = new Date(year, month - 1, day);
                if (!value.isLunar && (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day)) {
                    errors.push({ field: "birthday", message: "生日不是有效日期" });
                }
            }
        }
        return errors;
    }
    function clearFieldError(field: ValidationField): void {
        if (!(field in fieldErrors)) return;
        const next = { ...fieldErrors };
        delete next[field];
        fieldErrors = next;
        if (validationFocusField === field) validationFocusField = null;
    }
    async function showFieldError(issue: ValidationIssue): Promise<void> {
        fieldErrors = { [issue.field]: issue.message };
        validationFocusField = issue.field;
        if (issue.field === "birthday") moreOpen = true;
        await tick();
        const target = issue.field === "email"
            ? emailInput
            : issue.field === "birthday"
                ? birthdayField?.querySelector<HTMLElement>("input, select")
                : null;
        target?.focus();
    }
    // 使用 .by 形式与编辑器逻辑的无 Svelte 运行时测试夹具保持兼容；
    // 这里的派生值仍会由 Svelte 编译器按依赖追踪更新。
    const profileSupported = $derived.by(() => Boolean(onLoadRelationshipLabels || (onLoadOrgCandidates && onAddOrgMembership)));
    const activeOrgIds = $derived.by(() => new Set(orgMemberships.filter((membership) => membership.status === "active").map((membership) => membership.orgDocId)));
    const selectedOrgIds = $derived.by(() => orgDrafts.map((entry) => entry.orgDocId));
    const quickOrgFormalCandidates = $derived.by(() => orgCandidates.filter((org) => {
        if (org.archived) return false;
        if (activeOrgIds.has(org.docId)) return false;
        if (orgDrafts.some((entry) => entry.orgDocId === org.docId)) return false;
        return true;
    }));
    const moreSummary = $derived.by(() => {
        const parts: string[] = [];
        if (quickUnitCompany.trim() || orgMemberships.length > 0 || orgDrafts.length > 0) parts.push(text("c3_1254_contacts_summaryUnit", "单位"));
        if (draft.birthday.trim()) parts.push(text("formBirthday", "生日"));
        if (draft.website.trim() || addressDraft.trim() || residentDraft || hometownDraft) parts.push(text("c3_1254_contacts_summaryRegion", "地区地址"));
        if (!person.isSelf && relationshipDraft.trim()) parts.push(text("c3_1254_contacts_summaryRelation", "关系"));
        if (parts.length === 0) return text("c3_1254_contacts_moreSummaryEmpty", "按需展开，均可留空");
        return text("c3_1254_contacts_moreSummaryFilled", "已填：{fields}", {
            fields: parts.join(text("c3_1254_contacts_listSep", "、")),
        });
    });
    function affiliationLabel(kind: OrgAffiliationKind | undefined): string {
        return kind === "family" ? "家庭" : kind === "work" ? "工作单位" : kind === "education" ? "学校" : "其他组织";
    }
    function addOrgDraft(org: { docId: string; name: string; archived?: boolean }, historical = false): void {
        if (orgDrafts.some((entry) => entry.orgDocId === org.docId)) return;
        orgDrafts = [...orgDrafts, { orgDocId: org.docId, name: org.name, archived: Boolean(org.archived),
            affiliationKind: org.name.trim() === "家庭" ? "family" : "unspecified",
            status: org.archived || historical ? "former" : "active", statusLabel: "", department: "", title: "", joinedOn: "", leftOn: "", note: "", detailsOpen: Boolean(org.archived || historical) }];
    }
    function toggleOrgDraft(docId: string): void {
        const existing = orgDrafts.find((entry) => entry.orgDocId === docId);
        if (existing?.attempted) { profileError = "这段经历的保存结果待核实，请先核实并重试，保留原输入。"; moreOpen = true; return; }
        if (existing) requestRemoveOrgDraft(existing);
        else {
            const org = orgCandidates.find((entry) => entry.docId === docId);
            if (org) addOrgDraft(org);
        }
    }
    function orgDraftHasDetails(entry: OrgDraft): boolean {
        return entry.affiliationKind !== "unspecified" || entry.status !== "active"
            || [entry.department, entry.title, entry.joinedOn, entry.leftOn, entry.statusLabel, entry.note].some((value) => Boolean(value?.trim()));
    }
    function removeOrgDraftNow(docId: string): void {
        orgDrafts = orgDrafts.filter((item) => item.orgDocId !== docId);
        removingOrgDocId = "";
        void tick().then(focusOrganizationSelector);
    }
    async function requestRemoveOrgDraft(entry: OrgDraft): Promise<void> {
        if (profileBusy) return;
        if (entry.attempted) {
            const confirmed = await confirmDialog({
                title: "放弃待核实草稿",
                message: "仅放弃这条本地待核实草稿；可能已保存的组织归属不会撤销。请在已有经历中核对。确定放弃？",
                confirmLabel: "放弃",
                cancelLabel: "保留",
                danger: true,
            });
            if (!confirmed) return;
            removeOrgDraftNow(entry.orgDocId);
            return;
        }
        if (orgDraftHasDetails(entry)) {
            removingOrgDocId = entry.orgDocId;
            void tick().then(() => {
                if (removingOrgDocId === entry.orgDocId) organizationRemovalPanel?.focus({ preventScroll: true });
            });
            return;
        }
        removeOrgDraftNow(entry.orgDocId);
    }
    function changeOrgDraftStatus(entry: OrgDraft, status: OrgMembershipStatus): void {
        entry.status = status;
        if (status === "active") entry.leftOn = "";
        else entry.detailsOpen = true;
    }
    function discardOrgDraft(entry: OrgDraft): void {
        requestRemoveOrgDraft(entry);
    }
    function focusOrganizationSelector(): void {
        profileSection?.querySelector<HTMLButtonElement>(".lvct-org-multi__trigger")?.focus({ preventScroll: true });
    }
    function keepOrganizationDraft(): void {
        removingOrgDocId = "";
        void tick().then(focusOrganizationSelector);
    }
    function confirmRemoveOrganizationDraft(): void {
        if (!removingOrgDocId) return;
        removeOrgDraftNow(removingOrgDocId);
    }
    function changeEditingOrgStatus(status: OrgMembershipStatus): void {
        editingOrgStatus = status;
        if (status === "active") editingOrgLeftOn = "";
    }
    const profileDirty = $derived.by(() =>
        Boolean(relationshipSnapshot && onSaveRelationshipLabels && relationshipDraft !== (relationshipSnapshot.record?.labels ?? []).join("、"))
            || orgDrafts.length > 0 || Boolean(editingMembershipId),
    );
    async function loadProfileEditor(preserveDraft = false): Promise<void> {
        if (!profileSupported || !alive) return;
        profileLoading = true;
        profileError = "";
        try {
            // 本人档案没有“与我的关系”这一条关系事实；跳过该读取，避免
            // verifiedReferences 将 selfDocId === personDocId 判定为非法并阻断组织资料。
            const [memberships, candidates, lwList] = await Promise.all([
                onLoadOrgMemberships ? onLoadOrgMemberships(person.docId) : Promise.resolve([]),
                onLoadOrgCandidates ? onLoadOrgCandidates() : Promise.resolve([]),
                onLoadLightweightOrgs ? onLoadLightweightOrgs(person.docId).catch(() => baseLightweightOrgs) : Promise.resolve(baseLightweightOrgs),
            ]);
            if (!alive) return;
            orgMemberships = memberships;
            orgCandidates = candidates;
            if (!preserveDraft && !lightweightDirty) {
                baseLightweightOrgs = lwList;
                quickUnitCompany = lwList[0]?.company ?? "";
                quickUnitFormalDocId = "";
                quickUnitDept = lwList[0]?.department ?? "";
                quickUnitTitle = lwList[0]?.title ?? "";
                quickUnitKind = lwList[0]?.kind ?? "work";
            }
            if (!person.isSelf && onLoadRelationshipLabels) {
                const relationship = await onLoadRelationshipLabels(person.docId);
                if (!alive) return;
                if (!preserveDraft || !relationshipSnapshot) relationshipSnapshot = relationship;
                if (!preserveDraft) relationshipDraft = relationship?.record?.labels.join("、") ?? "";
            } else {
                relationshipSnapshot = null;
                if (!preserveDraft) relationshipDraft = "";
            }
        } catch (error) {
            profileError = requestErrorMessage(error);
            moreOpen = true;
        } finally { profileLoading = false; }
    }
    /** 新建组织后留在编辑页，并立即刷新候选，避免用户看到过期的“暂无组织”。 */
    async function createOrganizationFromEditor(initialName = ""): Promise<void> {
        if (!onCreateOrganization || creatingOrganization || profileBusy || profileLoading) return;
        creatingOrganization = true;
        profileError = "";
        try {
            const created = await onCreateOrganization(initialName);
            if (!alive) return;
            // 创建不重置其他未保存输入；只依靠返回的文档 ID，不按名称匹配。
            if (created) {
                orgCandidates = [...orgCandidates.filter((entry) => entry.docId !== created.docId), created];
                addOrgDraft(created);
                profileMessage = `已创建「${created.name}」并选中，设置归属后保存。`;
            }
            if (onLoadOrgCandidates) {
                const candidates = await onLoadOrgCandidates();
                if (alive) orgCandidates = created && !candidates.some((entry) => entry.docId === created.docId) ? [...candidates, created] : candidates;
            }
        } catch (error) {
            profileError = requestErrorMessage(error);
            moreOpen = true;
        } finally {
            creatingOrganization = false;
            // 候选刷新会重建组织区内容；恢复当前按钮，创建成功后则进入已更新的组织选择框。
            // 让出一帧：嵌套资料弹窗的卸载清理也可能在这一帧恢复自己的焦点，后设者生效。
            await tick();
            await new Promise((resolve) => setTimeout(resolve, 0));
            const target = profileSection?.querySelector<HTMLElement>(".lvct-org-multi__trigger");
            if (target?.isConnected) {
                // 组织区在无草稿时会折叠；先展开承载控件，否则 focus() 落在不可见元素上无效。
                let disclosure = target.closest("details");
                while (disclosure) {
                    if (!disclosure.open) { disclosure.open = true; await tick(); }
                    disclosure = disclosure.parentElement?.closest("details") ?? null;
                }
                target.focus({ preventScroll: true });
            }
        }
    }
    function membershipSnapshot(membership: import("../../services/org").PersonOrgMembershipView): OrgMembership {
        return { id: membership.id, orgDocId: membership.orgDocId, personDocId: person.docId,
            department: membership.department, title: membership.title, joinedOn: membership.joinedOn,
            leftOn: membership.leftOn, status: membership.status, ...(membership.statusLabel ? { statusLabel: membership.statusLabel } : {}),
            ...(membership.affiliationKind ? { affiliationKind: membership.affiliationKind } : {}),
            ...(membership.note ? { note: membership.note } : {}) };
    }
    function startEditMembership(membership: import("../../services/org").PersonOrgMembershipView): void {
        if (profileBusy || profileLoading || membership.removed) return;
        if (editingAttemptedInput) { profileError = "请先核实正在编辑经历的原保存结果，或取消这条本地编辑。"; moreOpen = true; return; }
        editingMembershipId = membership.id;
        editingMembershipSnapshot = membershipSnapshot(membership);
        editingOrgDepartment = membership.department;
        editingOrgTitle = membership.title;
        editingOrgJoinedOn = membership.joinedOn;
        editingOrgLeftOn = membership.leftOn;
        editingOrgStatus = membership.archived ? "former" : membership.status;
        editingOrgStatusLabel = membership.statusLabel ?? "";
        editingOrgNote = membership.note ?? "";
        editingOrgKind = membership.affiliationKind ?? "unspecified";
    }
    async function cancelEditMembership(): Promise<void> {
        if (editingAttemptedInput) {
            const confirmed = await confirmDialog({
                title: text("personEditDiscardDraftTitle", "放弃编辑草稿"),
                message: text("personEditDiscardDraftMsg", "仅放弃本地编辑草稿，可能已保存的组织经历不会撤销。确定放弃？"),
                confirmLabel: text("personEditDiscardDraftConfirm", "放弃"),
                cancelLabel: text("personEditContinueEditing", "继续编辑"),
                danger: true,
            });
            if (!confirmed) return;
        }
        editingMembershipId = "";
        editingMembershipSnapshot = null;
        editingAttemptedInput = null;
    }
    async function saveEditMembership(): Promise<void> { await saveProfileEditor(); }
    async function removeMembership(membership: import("../../services/org").PersonOrgMembershipView): Promise<void> {
        if (!onRemoveOrgMembership || profileBusy || profileLoading || removingMembershipId) return;
        removingMembershipId = membership.id;
        try {
            const confirmed = await confirmDialog({
                title: text("personEditRemoveOrgTitle", "删除组织经历"),
                message: text("personEditRemoveOrgMsg", "确定删除「{org}」的这段组织经历吗？正常离职或毕业请编辑状态并保留历史。", { org: membership.orgName }),
                confirmLabel: text("common.delete", "删除"),
                cancelLabel: text("common.cancel", "取消"),
                danger: true,
            });
            if (!confirmed) return;
            profileBusy = true;
            profileError = "";
            try {
                const result = await onRemoveOrgMembership(membership.id, membershipSnapshot(membership));
                if (!alive) return;
                const report = result as OrgMembershipWriteReport | undefined;
                if (report?.fact === "verified" && Array.isArray(report.projections)) membershipReports = [...membershipReports, report];
                else {
                    if (!onLoadOrgMemberships) throw new Error(text("personEditRemoveOrgNeedReread", "删除结果待核实，请重新读取组织经历，未再次删除。"));
                    orgMemberships = await onLoadOrgMemberships(person.docId);
                    if (!alive) return;
                    if (orgMemberships.some((entry) => entry.id === membership.id)) throw new Error(text("personEditRemoveOrgStillExists", "删除结果未核实，请重新读取后核对，已保留原经历。"));
                }
                if (editingMembershipId === membership.id) { editingMembershipId = ""; editingMembershipSnapshot = null; editingAttemptedInput = null; }
                profileMessage = text("personEditOrgRemoved", "组织归属已删除");
                onSaved();
                await loadProfileEditor(true);
            } catch (error) { profileError = requestErrorMessage(error); moreOpen = true; }
            finally { profileBusy = false; }
        } finally {
            if (alive) removingMembershipId = null;
        }
    }
    // 运行时由 Svelte 注入 onMount；控制逻辑单测以无生命周期夹具执行，需安全跳过。
    if (typeof onMount === "function") onMount(() => {
        if (!prefersTouchNoAutoFocus()) void tick().then(() => { if (alive) phoneInput?.focus({ preventScroll: true }); });
        if (profileSupported) void loadProfileEditor();
        if (noteSupported) void startPersonNoteLoad();
    });
    function orgDraftInput(entry: OrgDraft): OrgDraftInput {
        return { department: entry.department.trim(), title: entry.title.trim(), joinedOn: entry.joinedOn, leftOn: entry.leftOn,
            status: entry.status, statusLabel: entry.statusLabel.trim(), affiliationKind: entry.affiliationKind, note: entry.note.trim() };
    }
    function matchesOrgInput(membership: OrgMembership, orgDocId: string, input: OrgDraftInput): boolean {
        return membership.orgDocId === orgDocId && membership.personDocId === person.docId
            && membership.department === input.department && membership.title === input.title
            && membership.joinedOn === input.joinedOn && membership.leftOn === input.leftOn && membership.status === input.status
            && (membership.affiliationKind ?? "unspecified") === input.affiliationKind
            && (membership.statusLabel ?? "") === input.statusLabel && (membership.note ?? "") === input.note;
    }
    function validateOrgInput(input: OrgDraftInput, name: string): void {
        if (!isValidMembershipPeriod(input.joinedOn, input.leftOn, input.status)) throw new Error(`「${name}」的日期无效：开始不能晚于结束，当前归属不能有结束日期。`);
        if (!isValidOrgStatusLabel(input.statusLabel) || !isValidOrgMembershipNote(input.note)) throw new Error(`「${name}」的自定义状态或成员备注格式无效。`);
    }
    function orgDetailsSummary(entry: OrgDraft): string {
        const count = [entry.department, entry.title, entry.joinedOn, entry.leftOn, entry.statusLabel, entry.note].filter((value) => value.trim()).length;
        return count ? `已填写 ${count} 项，收起后仍会保存` : "部门、职位、日期与备注（可选）";
    }
    async function showOrgDraftError(entry: OrgDraft, message: string, field?: OrgDraft["errorField"]): Promise<void> {
        entry.error = message;
        entry.errorField = field;
        entry.detailsOpen = true;
        moreOpen = true;
        await tick();
        if (!alive) return;
        const card = [...(profileSection?.querySelectorAll<HTMLElement>(".lvct-person-edit__org-draft") ?? [])].find((node) => node.dataset.orgDocId === entry.orgDocId);
        // 原生 toggle 异步派发；刚收起即保存时也以当前 DOM 为准展开无效字段。
        const details = card?.querySelector<HTMLDetailsElement>(".lvct-person-edit__org-more");
        if (details && !details.open) details.open = true;
        const input = field ? card?.querySelector<HTMLElement>(`[data-org-field="${field}"]:not([disabled])`) : undefined;
        (input ?? card?.querySelector<HTMLElement>(".lvct-person-edit__org-error"))?.focus({ preventScroll: true });
        if (card && profileSection) {
            const container = profileSection.closest<HTMLElement>(".lvct-dialog-panel__body, .lvct-dialog-panel, .b3-dialog__body");
            const node = input ?? card;
            if (container) {
                const rect = node.getBoundingClientRect(), frame = container.getBoundingClientRect();
                if (rect.top < frame.top + 64) container.scrollTop -= frame.top + 64 - rect.top;
                else if (rect.bottom > frame.bottom - 16) container.scrollTop += rect.bottom - frame.bottom + 16;
            }
        }
    }
    function keepMembershipReport(result: unknown, expectedOrgId?: string, input?: OrgDraftInput): OrgMembership | undefined {
        const report = result as OrgMembershipWriteReport | undefined;
        if (!report || report.fact !== "verified" || !report.membership || !Array.isArray(report.projections)) return undefined;
        const org = orgCandidates.find((entry) => entry.docId === report.membership.orgDocId);
        orgMemberships = [...orgMemberships.filter((entry) => entry.id !== report.membership.id),
            { ...report.membership, orgName: org?.name ?? report.membership.orgDocId, archived: Boolean(org?.archived), removed: false, reachable: true }];
        if (expectedOrgId && input && !matchesOrgInput(report.membership, expectedOrgId, input)) {
            throw new Error("该组织已有不同的归属记录，本次设置未保存。请核对已有经历后编辑，未覆盖原记录。");
        }
        membershipReports = [...membershipReports, report];
        return report.membership;
    }
    async function saveProfileEditor(): Promise<void> {
        if (!alive || profileBusy || profileLoading || creatingOrganization || removingOrgDocId || !profileDirty) return;
        profileBusy = true;
        profileError = "";
        profileMessage = "";
        let changed = false;
        let validationFocus: { entry: OrgDraft; message: string; field: OrgDraft["errorField"] } | undefined;
        try {
            // 未知写后结果先按原完整输入核对。重读失败时保持原草稿，不发送新写入。
            if (orgDrafts.some((entry) => entry.attempted) || editingAttemptedInput) {
                if (!onLoadOrgMemberships) throw new Error("无法核实原保存结果，请重新打开并核对组织经历。");
                orgMemberships = await onLoadOrgMemberships(person.docId);
                if (!alive) return;
                if (editingAttemptedInput && editingMembershipSnapshot
                    && orgMemberships.some((item) => item.id === editingMembershipId && matchesOrgInput(membershipSnapshot(item), editingMembershipSnapshot!.orgDocId, editingAttemptedInput!))) {
                    recoveredMemberships = [...recoveredMemberships, "已编辑经历"];
                    editingMembershipId = "";
                    editingMembershipSnapshot = null;
                    editingAttemptedInput = null;
                    changed = true;
                }
                for (const entry of [...orgDrafts]) {
                    if (entry.attempted && orgMemberships.some((membership) => matchesOrgInput(membershipSnapshot(membership), entry.orgDocId, entry.attempted!))) {
                        orgDrafts = orgDrafts.filter((item) => item.orgDocId !== entry.orgDocId);
                        recoveredMemberships = [...recoveredMemberships, entry.name];
                        changed = true;
                    } else if (entry.attempted?.status === "active" && orgMemberships.some((membership) => membership.orgDocId === entry.orgDocId && membership.status === "active")) {
                        entry.attempted = undefined;
                        throw new Error(`「${entry.name}」已有不同的当前归属。本次草稿已保留，请编辑已有经历、改为历史，或取消选择。`);
                    }
                }
            }
            const reservedActiveOrgIds = new Set(activeOrgIds);
            if (editingMembershipSnapshot?.status === "active" && editingOrgStatus === "former") reservedActiveOrgIds.delete(editingMembershipSnapshot.orgDocId);
            const editInput: OrgDraftInput = { department: editingOrgDepartment.trim(), title: editingOrgTitle.trim(), joinedOn: editingOrgJoinedOn,
                leftOn: editingOrgLeftOn, status: editingOrgStatus, statusLabel: editingOrgStatusLabel.trim(), affiliationKind: editingOrgKind, note: editingOrgNote.trim() };
            if (editingMembershipId) {
                validateOrgInput(editInput, "正在编辑的经历");
                if (editingMembershipSnapshot?.status === "former" && editInput.status === "active"
                    && reservedActiveOrgIds.has(editingMembershipSnapshot.orgDocId)) throw new Error("该组织已有其他当前归属，不能恢复这段历史经历。");
            }
            // 所有条目统一校验完成，才开始第一项写入。
            for (const entry of orgDrafts) {
                const input = { ...(entry.attempted ?? orgDraftInput(entry)) };
                entry.error = "";
                entry.errorField = undefined;
                try { validateOrgInput(input, entry.name); }
                catch (error) {
                    const field = !isValidMembershipPeriod(input.joinedOn, "", "former") ? "joinedOn"
                        : !isValidMembershipPeriod(input.joinedOn, input.leftOn, input.status) ? "leftOn"
                        : !isValidOrgStatusLabel(input.statusLabel) ? "statusLabel" : "note";
                    validationFocus = { entry, message: requestErrorMessage(error), field };
                    throw error;
                }
                if (entry.archived && input.status === "active") throw new Error(`「${entry.name}」已归档，只能补录历史经历。`);
                if (input.status === "active") {
                    if (reservedActiveOrgIds.has(entry.orgDocId)) throw new Error(`「${entry.name}」已有当前归属，请编辑已有经历，或将新经历设为已离开。`);
                    reservedActiveOrgIds.add(entry.orgDocId);
                }
            }
            if (editingMembershipId && editingMembershipSnapshot && onUpdateOrgMembership) {
                editingAttemptedInput = { ...editInput };
                const result = await onUpdateOrgMembership(editingMembershipId, editInput, editingMembershipSnapshot);
                if (!alive) return;
                const membership = keepMembershipReport(result, editingMembershipSnapshot.orgDocId, editInput);
                if (!membership) {
                    if (!onLoadOrgMemberships) throw new Error("编辑结果待核实，请保留原输入并重试。");
                    orgMemberships = await onLoadOrgMemberships(person.docId);
                    if (!alive) return;
                    if (!orgMemberships.some((item) => item.id === editingMembershipId && matchesOrgInput(membershipSnapshot(item), editingMembershipSnapshot!.orgDocId, editInput))) throw new Error("编辑结果待核实，请保留原输入并重试。");
                    recoveredMemberships = [...recoveredMemberships, "已编辑经历"];
                }
                editingMembershipId = "";
                editingMembershipSnapshot = null;
                editingAttemptedInput = null;
                changed = true;
            }
            if (relationshipSnapshot && onSaveRelationshipLabels && relationshipSnapshot.selfDocId
                && relationshipDraft !== (relationshipSnapshot.record?.labels ?? []).join("、")) {
                const record = await onSaveRelationshipLabels(person.docId, relationshipSnapshot.selfDocId,
                    relationshipDraft.split(/[、,，\n]/).map((label) => label.trim()).filter(Boolean),
                    relationshipSnapshot.record ? { ...relationshipSnapshot.record, labels: [...relationshipSnapshot.record.labels] } : null);
                if (!alive) return;
                relationshipSnapshot = { selfDocId: record.selfDocId, record };
                relationshipDraft = record.labels.join("、");
                changed = true;
            }
            if (onAddOrgMembership) {
                for (const entry of [...orgDrafts]) {
                    if (!alive) return;
                    const input = { ...(entry.attempted ?? orgDraftInput(entry)) };
                    entry.attempted = { ...input };
                    const result = await onAddOrgMembership(person.docId, entry.orgDocId, input);
                    if (!alive) return;
                    let membership: OrgMembership | undefined;
                    try { membership = keepMembershipReport(result, entry.orgDocId, input); }
                    catch (error) { entry.attempted = undefined; throw error; }
                    // 兼容旧回调时仍要求重读核实，而不凭 Promise resolve 宣称成功。
                    if (!membership) {
                        if (!onLoadOrgMemberships) throw new Error("保存结果待核实，已保留原输入，请重新读取后重试。");
                        orgMemberships = await onLoadOrgMemberships(person.docId);
                        if (!orgMemberships.some((item) => matchesOrgInput(membershipSnapshot(item), entry.orgDocId, input))) throw new Error("保存结果待核实，已保留原输入，请核实并重试。");
                        recoveredMemberships = [...recoveredMemberships, entry.name];
                    }
                    orgDrafts = orgDrafts.filter((item) => item.orgDocId !== entry.orgDocId);
                    changed = true;
                }
            }
            profileMessage = "组织归属与关系称谓已保存";
        } catch (error) {
            profileError = requestErrorMessage(error);
            moreOpen = true;
        } finally {
            if (changed && alive) onSaved();
            profileBusy = false;
            if (validationFocus && alive) await showOrgDraftError(validationFocus.entry, validationFocus.message, validationFocus.field);
        }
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
    // B06：字段级改动明细 + 「保存并离开」（persist 抛错则留在原地）
    async function persist(retrying = false): Promise<void> {
        if (!alive) throw new Error("编辑窗口已关闭，未发送新写入");
        if (!groupValid) throw new Error(text("groupCustomEmpty", "请输入分组名称。"));
        const tags = tagsText.split(/[，,、\s]+/).map((tag) => tag.trim()).filter((tag) => tag.length > 0);
        const phoneValues = splitPhoneInput(draft.phone);
        // 总表 phone 单元格始终只写主号码；其余号码由 persistAll 对齐到 phone 渠道。
        const next = { ...draft, phone: phoneValues[0] ?? "", tags };
        const validationErrors = validateEditDraft(next);
        if (validationErrors.length > 0) {
            await showFieldError(validationErrors[0]);
            throw new Error(validationErrors.map((issue) => issue.message).join("；"));
        }
        const changed = pending ? changedContactWriteFields(pending.draft, next) : [];
        if (pending && changed.length > 0 && (retrying || pending.report.unknown.length > 0)) {
            throw new Error("草稿与原请求不同；未知字段请先恢复原输入并核实，明确失败后修改输入请使用保存");
        }
        const fields = pending?.report.unresolved.map((failure) => failure.field);
        const report = pending && changed.length === 0
            ? await retryContactFields(writeSettings, target.itemId, pending.draft, fields!, target, () => alive)
            : await updateContactFields(writeSettings, target.itemId, next, {
                expected: target, canWrite: () => alive,
                ...(pending ? { onlyFields: [...new Set([...fields!, ...changed])] } : {}),
            });
        if (!alive) return;
        pending = { draft: { ...next, tags: [...tags] }, report };
        failedFields = report.unresolved.map((failure) => failure.field);
        if (!report.complete) {
            throw new Error(`字段尚未完成：${report.unresolved.map((failure) => `${failure.label}（${failure.message}）`).join("、")}；已核实字段保留，请核实并重试未完成字段`);
        }
        const displayPhone = phoneValues.join("、");
        if (draft.phone !== displayPhone) draft.phone = displayPhone;
        baseSnapshot = { ...next, phone: displayPhone, tags: [...tags] };
        onSaved();
    }

    async function retryFailed(): Promise<void> {
        if (running || profileBusy || noteExtractBusy || creatingOrganization || (profileSupported && profileLoading) || failedFields.length === 0) return;
        running = true;
        errorText = "";
        try {
            await persist(true);
            if (profileDirty) {
                await saveProfileEditor();
                if (profileError) throw new Error(profileError);
            }
            if (noteDirty) await savePersonNoteDraft();
            if (alive) onClose();
        } catch (error) {
            if (alive) errorText = requestErrorMessage(error);
        } finally {
            running = false;
        }
    }
    function draftChanges(): string[] {
        const changes: string[] = [];
        const empty = text("guardEmpty", "（空）");
        const fields = [
            [text("formName", "姓名"), "name"], [text("formPhone", "电话"), "phone"],
            [text("formEmail", "邮箱"), "email"], [text("formWechat", "微信"), "wechat"],
            [text("formWebsite", "网站"), "website"], [text("formBirthday", "生日"), "birthday"],
        ] as const;
        for (const [label, key] of fields) {
            if (draft[key] !== baseSnapshot[key]) {
                changes.push(text("guardFieldChange", "{field}：{from} → {to}", { field: label, from: String(baseSnapshot[key]) || empty, to: String(draft[key]) || empty }));
            }
        }
        if (draft.isLunar !== baseSnapshot.isLunar) {
            changes.push(text("guardFieldChange", "{field}：{from} → {to}", { field: text("formLunar", "农历生日"), from: baseSnapshot.isLunar ? "✓" : empty, to: draft.isLunar ? "✓" : empty }));
        }
        if (draft.group !== baseSnapshot.group) {
            changes.push(text("guardFieldChange", "{field}：{from} → {to}", { field: text("formGroup", "分组"), from: baseSnapshot.group || empty, to: draft.group || empty }));
        }
        const originalTags = baseSnapshot.tags.join(" ");
        if (tagsText !== originalTags) {
            changes.push(text("guardTagsChange", "标签：{from} → {to}", { from: originalTags || empty, to: tagsText || empty }));
        }
        return changes;
    }
    const profileChanges = (): string[] => profileDirty ? ["组织归属或与我的关系有未保存修改"] : [];
    const baseDraftDirty = (): boolean => JSON.stringify({ ...draft, tags: tagsText.split(/[，,、\s]+/).filter(Boolean) }) !== JSON.stringify(baseSnapshot);
    async function persistAll(): Promise<void> {
        if (noteExtractBusy) throw new Error(text("c3_1255_contacts_noteExtractBusy", "要点正在写入，请稍候再保存。"));
        if (profileSupported && (profileLoading || profileBusy || creatingOrganization)) throw new Error("组织资料正在处理，请稍后再保存。");
        if (baseDraftDirty()) await persist();
        const clearResidentCoords = residentNeedsCoordClear || !addressDraft.trim();
        const effectiveResident = clearResidentCoords ? withoutPreciseCoords(residentDraft) : residentDraft;
        if ((locationsDirty || residentNeedsCoordClear) && onSaveLocations) {
            if (locationsReadFailed) throw new Error("常住地/籍贯读取失败，已禁止保存以避免覆盖已有条目；请关闭重开后重试");
            const nextLocs: ContactLocations = {
                ...(effectiveResident ? { resident: effectiveResident } : {}),
                ...(hometownDraft ? { hometown: hometownDraft } : {}),
                ...(baseLocationsSnapshot.mapPrimaryRole ? { mapPrimaryRole: baseLocationsSnapshot.mapPrimaryRole } : {}),
            };
            await onSaveLocations(target.docId, nextLocs);
            if (alive) {
                residentDraft = effectiveResident;
                baseLocationsSnapshot = nextLocs;
                onSaved();
            }
        }
        const phoneValues = splitPhoneInput(draft.phone);
        if ((phoneChannelsDirty || addressDirty) && onSaveChannels) {
            if (channelsReadFailed) throw new Error("通讯条目读取失败，已禁止保存电话/地址以避免覆盖已有条目；请关闭重开后重试");
            let nextChannels = channelsSnapshot;
            if (phoneChannelsDirty) nextChannels = upsertPhoneChannels(nextChannels, phoneValues);
            if (addressDirty) {
                nextChannels = upsertAddressChannel(
                    nextChannels,
                    addressDraft,
                    channelPreciseCoords(addressPickedLocation, addressDraft),
                );
            }
            await onSaveChannels(target.docId, nextChannels);
            if (alive) {
                channelsSnapshot = nextChannels;
                basePhoneValues = [...phoneValues];
                const displayPhone = phoneValues.join("、");
                if (draft.phone !== displayPhone) draft.phone = displayPhone;
                if (addressDirty) {
                    baseAddressSnapshot = addressDraft.trim();
                    addressPickedLocation = undefined;
                    pickedAddress = "";
                    residentPicked = false;
                }
                onSaved();
            }
        }
        if (profileDirty) {
            await saveProfileEditor();
            if (profileError) throw new Error(profileError);
        }
        if (noteDirty) await savePersonNoteDraft();
        if (lightweightDirty) {
            const trimmedCompany = quickUnitCompany.trim();
            if (quickUnitFormalDocId && trimmedCompany && onAddOrgMembership) {
                if (orgMemberships.some((m) => m.orgDocId === quickUnitFormalDocId && m.status === "active")) {
                    throw new Error(`「${trimmedCompany}」已有当前正式归属，请在下方已有经历中编辑`);
                }
                await onAddOrgMembership(target.docId, quickUnitFormalDocId, {
                    department: quickUnitDept.trim(),
                    title: quickUnitTitle.trim(),
                    affiliationKind: quickUnitKind,
                    status: "active",
                });
                if (onSaveLightweightOrgs && baseLightweightOrgs.length > 0 && baseLightweightOrgs[0].company.trim().toLowerCase() === trimmedCompany.toLowerCase()) {
                    const remaining = baseLightweightOrgs.slice(1);
                    const savedLw = await onSaveLightweightOrgs(target.docId, remaining);
                    if (alive) baseLightweightOrgs = savedLw;
                }
                if (alive) {
                    quickUnitCompany = "";
                    quickUnitFormalDocId = "";
                    quickUnitDept = "";
                    quickUnitTitle = "";
                    onSaved();
                }
            } else if (onSaveLightweightOrgs) {
                let nextList: LightweightAffiliation[];
                if (!trimmedCompany) {
                    nextList = baseLightweightOrgs.slice(1);
                } else if (baseLightweightOrgs.length > 0) {
                    nextList = [
                        {
                            ...baseLightweightOrgs[0],
                            company: trimmedCompany,
                            ...(quickUnitDept.trim() ? { department: quickUnitDept.trim() } : { department: undefined }),
                            ...(quickUnitTitle.trim() ? { title: quickUnitTitle.trim() } : { title: undefined }),
                            kind: quickUnitKind,
                            updatedAt: Date.now(),
                        },
                        ...baseLightweightOrgs.slice(1),
                    ];
                } else {
                    nextList = [{
                        id: newLightweightAffiliationId(),
                        company: trimmedCompany,
                        ...(quickUnitDept.trim() ? { department: quickUnitDept.trim() } : {}),
                        ...(quickUnitTitle.trim() ? { title: quickUnitTitle.trim() } : {}),
                        kind: quickUnitKind,
                        updatedAt: Date.now(),
                    }];
                }
                const savedLw = await onSaveLightweightOrgs(target.docId, nextList);
                if (alive) {
                    baseLightweightOrgs = savedLw;
                    quickUnitCompany = savedLw[0]?.company ?? "";
                    quickUnitFormalDocId = "";
                    quickUnitDept = savedLw[0]?.department ?? "";
                    quickUnitTitle = savedLw[0]?.title ?? "";
                    quickUnitKind = savedLw[0]?.kind ?? "work";
                    onSaved();
                }
            }
        }
    }
    let formRoot: HTMLDivElement | undefined = $state();
    const closeGuardItem = {
        busy: () => running || profileBusy || profileLoading || creatingOrganization || noteExtractBusy,
        dirty: () => baseDraftDirty() || profileDirty || locationsDirty || addressDirty || phoneChannelsDirty || lightweightDirty || noteDirty,
        changes: () => [...draftChanges(), ...((locationsDirty || addressDirty) ? ["常住地/籍贯/详细地址有未保存修改"] : []), ...(phoneChannelsDirty ? ["电话条目有未保存修改"] : []), ...(lightweightDirty ? ["单位与职务有未保存修改"] : []), ...(noteDirty ? [text("c3_1254_contacts_noteUnsaved", "备注有未保存修改")] : []), ...profileChanges()],
        save: persistAll,
    };
    const guardedClose = useCloseGuard(closeGuardItem);
    /* D-40：宿主 X/Esc/遮罩经同一守卫路由（返回 Promise 供拦截层重入门） */
    // svelte-ignore state_referenced_locally
    if (hostCloseChannel) {
        hostCloseChannel.request = (close) => guardedClose(close);
        hostCloseChannel.check = () => checkCloseGuardItem(closeGuardItem);
    }

    /* D-35：错误出现时焦点迁入错误块 */
    let errorEl: HTMLElement | undefined = $state();
    function focusError(): void {
        queueMicrotask(() => errorEl?.focus());
    }

    async function submit() {
        if (running || noteExtractBusy) return;
        const tags = tagsText.split(/[，,、\s]+/).map((tag) => tag.trim()).filter((tag) => tag.length > 0);
        const validationErrors = validateEditDraft({ ...draft, tags });
        if (validationErrors.length > 0) {
            errorText = "";
            await showFieldError(validationErrors[0]);
            return;
        }
        running = true;
        errorText = "";
        try {
            await persistAll();
            if (alive) onClose();
        } catch (error) {
            if (alive && ((validationFocusField && validationFocusField !== "name") || (profileError && orgDrafts.some((entry) => entry.error)))) {
                errorText = "";
            } else if (alive) {
                errorText = requestErrorMessage(error);
                focusError();
            }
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
        if (quickFillOpen || removingOrgDocId || removingMembershipId) return;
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
        void submit();
    }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="lvct-form" bind:this={formRoot}>
    <div class="lvct-form__toolbar">
        <button type="button" class="b3-button b3-button--text lvct-form__toolbar-btn" onclick={() => (quickFillOpen = true)} disabled={running}>
            <ClipboardPaste size={14} strokeWidth={1.6} />{text("qfOpen", "粘贴并识别")}
        </button>
    </div>

    <!-- 第 1 组：核心资料（高频字段置顶默认展开） -->
    <div class="lvct-person-edit__core">
        <div class="lvct-form__item lvct-person-edit__name">
            <span>{text("formName", "姓名")}</span>
            <div class="lvct-person-edit__name-value">{draft.name || "—"}</div>
            <small class="lvct-form__hint">{text("c3_1254_contacts_editNameHint", "姓名跟随人物文档名；如需修改，请在思源中重命名对应文档。")}</small>
        </div>
        <div class="lvct-form__grid">
            <label class="lvct-form__item">
                <span>{text("formPhone", "电话")}</span>
                <input id="lvct-person-edit-phone" class="b3-text-field fn__block" type="tel" bind:this={phoneInput} bind:value={draft.phone} placeholder={text("c3_1253_contacts_phoneMultiPlaceholder", "多个号码用顿号或分号分隔")} disabled={running} />
            </label>
            <label class="lvct-form__item">
                <span>{text("formWechat", "微信")}</span>
                <input class="b3-text-field fn__block" type="text" bind:value={draft.wechat} disabled={running} />
            </label>
            <label class="lvct-form__item">
                <span>{text("formEmail", "邮箱")}</span>
                <input class="b3-text-field fn__block" type="email" bind:this={emailInput} bind:value={draft.email} aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? "lvct-person-edit-email-error" : undefined} oninput={() => clearFieldError("email")} disabled={running} />
                {#if fieldErrors.email}<small id="lvct-person-edit-email-error" class="lvct-form__error" role="alert">{fieldErrors.email}</small>{/if}
            </label>
            <GroupField {i18n} value={draft.group} onValueChange={(value) => (draft.group = value)} onValidityChange={(valid) => (groupValid = valid)} label={text("formGroup", "分组")} ungroupedLabel={text("formUngrouped", "未分组")} {availableGroups} disabled={running} />
        </div>
        <div class="lvct-form__grid">
            <label class="lvct-form__item lvct-person-edit__tags">
                <span style="display: flex; align-items: center; justify-content: space-between;">
                    <span>{text("formTagsLabel", "标签（空格/逗号分隔）")}</span>
                    {#if suggestedTags.length > 0}
                        <button
                            type="button"
                            class="b3-button b3-button--text b3-button--small"
                            style="padding: 0 8px; font-size: 12px; color: var(--lvct-accent-text, #4756bc);"
                            onclick={applyAllSuggestedTags}
                            title="一键追加全部推断画像标签"
                        >{text("c3_1252_contacts_0068", "+ 采纳全部建议标签")}</button>
                    {/if}
                </span>
                <input class="b3-text-field fn__block" type="text" bind:value={tagsText} disabled={running} />
                {#if suggestedTags.length > 0}
                    <div style="display: flex; gap: 4px; flex-wrap: wrap; margin-top: 4px;">
                        <span class="ft__smaller" style="color: var(--lvct-text-3); display: inline-flex; align-items: center; gap: 3px;">
                            <Sparkles size={11} strokeWidth={1.6} /> {text("c3_1252_contacts_0069", "智能推断建议：")}
                        </span>
                        {#each suggestedTags as stag, i (stag + ":" + i)}
                            <button
                                type="button"
                                class="b3-chip font-size-11"
                                style="cursor: pointer;"
                                title={`点击将「${stag}」追加到标签`}
                                onclick={() => appendSuggestedTag(stag)}
                            >+ {stag}</button>
                        {/each}
                    </div>
                {/if}
            </label>
        </div>
        {#if noteSupported}
            <label class="lvct-form__item lvct-person-edit__note">
                <span>{text("c3_1254_contacts_noteLabel", "备注（想到什么写什么）")}</span>
                <textarea
                    class="b3-text-field fn__block"
                    rows="3"
                    maxlength="5000"
                    bind:value={noteDraft}
                    oninput={() => { noteRevision += 1; }}
                    placeholder={text("c3_1254_contacts_notePlaceholder", "比如：怎么认识的、近况、聊过什么、需要记的事…")}
                    disabled={running || noteLoading || noteLoadFailed || noteExtractBusy}
                    aria-invalid={Boolean(noteError)}
                ></textarea>
                {#if noteLoadFailed && noteError}
                    <small class="lvct-form__error" role="alert">{text("c3_1254_contacts_noteLoadFailed", "备注读取失败，已暂停编辑备注，避免覆盖原文；请重试读取。")} · {noteError} <button type="button" class="b3-button b3-button--text lvct-form__inline-action" onclick={() => void startPersonNoteLoad()} disabled={noteLoading}>{text("c3_1254_contacts_noteRetry", "重试读取备注")}</button></small>
                {:else if noteError}
                    <small class="lvct-form__error" role="alert">{noteError}</small>
                {:else}
                    <small class="lvct-form__hint">{noteLoading ? text("c3_1254_contacts_noteLoading", "正在读取备注…") : text("c3_1254_contacts_editNoteHint", "保存后与完整档案的个人备注同步。")}</small>
                {/if}
            </label>
            {#if noteFactExtractSupported}
                <div class="lvct-person-edit__note-extract">
                    <NoteFactExtractor
                        {i18n}
                        note={noteDraft}
                        mode="immediate"
                        disabled={running || noteLoading || noteLoadFailed || profileBusy}
                        onConfirm={commitNoteExtractedFacts}
                        onBusyChange={(busy) => { noteExtractBusy = busy; }}
                    />
                </div>
            {/if}
        {/if}
    </div>

    <!-- 第 2 组：更多资料（默认折叠；单位与组织 / 关系与称谓 / 生日、地区与网站） -->
    <details class="lvct-person-edit__accordion lvct-person-edit__more" bind:open={moreOpen}>
        <summary class="lvct-person-edit__accordion-summary lvct-person-edit__more-summary">
            <span id="lvct-person-edit-more-title">{text("c3_1254_contacts_moreToggle", "更多资料（可选）")}</span>
            <small class="ft__smaller ft__on-surface">{moreSummary}</small>
        </summary>
        <div class="lvct-person-edit__accordion-body lvct-person-edit__more-body">
    {#if profileSupported || lightweightSupported}
        <div class="lvct-person-edit__profile" bind:this={profileSection}>
            <section class="lvct-person-edit__group" aria-labelledby="lvct-person-edit-unit-title">
                <b id="lvct-person-edit-unit-title" class="lvct-person-edit__group-title">{text("c3_1254_contacts_groupOrg", "单位与组织")}</b>
                {#if lightweightSupported}
                    <div class="lvct-person-edit__quick-org">
                        <label class="lvct-form__item">
                            <span>{text("c3_1254_contacts_editUnitLabel", "单位 / 机构（当前或常用；选已有机构或直接输入）")}</span>
                            <OrgComboBox {i18n}
                                formalOrgs={quickOrgFormalCandidates}
                                people={regionUsagePeople as any}
                                value={quickUnitCompany}
                                selectedFormalDocId={quickUnitFormalDocId}
                                disabled={running || profileBusy}
                                onCreateFormal={onCreateOrganization ? async (name) => {
                                    const created = await onCreateOrganization(name);
                                    if (created && alive) {
                                        orgCandidates = [...orgCandidates.filter((e) => e.docId !== created.docId), created];
                                        quickUnitCompany = created.name;
                                        quickUnitFormalDocId = created.docId;
                                    }
                                } : undefined}
                                onChange={(sel) => {
                                    quickUnitCompany = sel.company;
                                    quickUnitFormalDocId = sel.formalOrgDocId;
                                }}
                            />
                        </label>
                        <small class="lvct-form__hint">{text("c3_1254_contacts_editUnitHint", "直接输入可保存为轻量单位；更多过往经历在下方添加。")}</small>
                        {#if quickUnitCompany.trim()}
                            <LightweightOrgMetaFields {i18n} bind:kind={quickUnitKind} bind:department={quickUnitDept} bind:title={quickUnitTitle} disabled={running || profileBusy} />
                        {/if}
                    </div>
                {/if}
                {#if profileSupported}
            {#if profileLoading}
                <p role="status">{text("c3_1252_contacts_0074", "正在读取可编辑资料…")}</p>
            {:else}
                {#if onLoadOrgCandidates && onAddOrgMembership}
                    <p class="lvct-form__hint">{text("c3_1254_contacts_moreOrgEntryHint", "添加其他组织经历（学校、过往单位等，可选多个）；已登记经历在下方核对。")}</p>
                    <OrgMultiSelect {i18n} items={orgCandidates} value={selectedOrgIds} existingIds={[...activeOrgIds]} lockedIds={orgDrafts.filter((entry) => entry.attempted).map((entry) => entry.orgDocId)}
                        disabled={profileBusy || running || Boolean(removingOrgDocId)} creating={creatingOrganization} onToggle={toggleOrgDraft}
                        onCreate={onCreateOrganization ? (name) => void createOrganizationFromEditor(name) : undefined} />
                    {#if removingOrgDocId}
                        {@const pendingOrg = orgDrafts.find((entry) => entry.orgDocId === removingOrgDocId)}
                        <div class="lvct-person-edit__org-confirm" role="alertdialog" aria-modal="false" aria-label="取消组织经历" tabindex="-1" bind:this={organizationRemovalPanel}
                            onkeydown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); keepOrganizationDraft(); } }}>
                            <p>{text("c3_1252_contacts_0076", "取消选择「")}{pendingOrg?.name ?? removingOrgDocId}{text("c3_1252_contacts_0077", "」将丢失已填写的组织资料。")}</p>
                            <button type="button" class="b3-button b3-button--cancel" onclick={keepOrganizationDraft}>{text("c3_1252_contacts_0078", "保留经历")}</button>
                            <button type="button" class="b3-button b3-button--outline" onclick={confirmRemoveOrganizationDraft}>{text("c3_1252_contacts_0079", "确认移除这条经历")}</button>
                        </div>
                    {/if}
                    {#each orgDrafts as entry (entry.orgDocId)}
                        <div class="lvct-person-edit__org-draft" data-org-doc-id={entry.orgDocId} oninput={() => { entry.error = ""; entry.errorField = undefined; }} onchange={() => { entry.error = ""; entry.errorField = undefined; }}>
                            <div class="lvct-person-edit__org-draft-head"><strong>{entry.name}</strong>
                                <button type="button" class="b3-button b3-button--text" aria-label={`${entry.attempted ? "放弃本地草稿" : "取消选择"}${entry.name}`} disabled={profileBusy} onclick={() => discardOrgDraft(entry)}>{entry.attempted ? "放弃本地草稿" : "取消选择"}</button>
                            </div>
                            <div class="lvct-form__grid">
                                <label class="lvct-form__item"><span>{text("c3_1252_contacts_0080", "归属分类")}</span><select class="b3-select fn__block" bind:value={entry.affiliationKind} disabled={profileBusy || Boolean(entry.attempted)}><option value="work">{text("c3_1252_contacts_0081", "工作单位")}</option><option value="education">{text("c3_1252_contacts_0082", "学校")}</option><option value="family">{text("c3_1252_contacts_0083", "家庭")}</option><option value="unspecified">{text("c3_1252_contacts_0084", "其他组织")}</option></select></label>
                                <label class="lvct-form__item"><span>{text("c3_1252_contacts_0085", "当前状态")}</span><select class="b3-select fn__block" value={entry.status} onchange={(event) => changeOrgDraftStatus(entry, event.currentTarget.value as OrgMembershipStatus)} disabled={profileBusy || Boolean(entry.attempted)}><option value="active" disabled={entry.archived}>{text("c3_1252_contacts_0086", "当前归属")}</option><option value="former">{text("c3_1252_contacts_0087", "已离开/毕业")}</option></select></label>
                            </div>
                            <details class="lvct-person-edit__org-more" bind:open={entry.detailsOpen}>
                                <summary><span>{text("c3_1252_contacts_0088", "更多设置")}</span><small class="ft__on-surface">{orgDetailsSummary(entry)}</small></summary>
                                <div class="lvct-form__grid">
                                <label class="lvct-form__item"><span>{text("c3_1252_contacts_0089", "部门/院系")}</span><input class="b3-text-field fn__block" bind:value={entry.department} disabled={profileBusy || Boolean(entry.attempted)} /></label>
                                <label class="lvct-form__item"><span>{text("c3_1252_contacts_0090", "职位/身份")}</span><input class="b3-text-field fn__block" bind:value={entry.title} disabled={profileBusy || Boolean(entry.attempted)} /></label>
                                <label class="lvct-form__item"><span>{text("c3_1252_contacts_0091", "开始日期")}</span><input class="b3-text-field fn__block" type="date" bind:value={entry.joinedOn} data-org-field="joinedOn" aria-invalid={entry.errorField === "joinedOn"} aria-describedby={entry.errorField === "joinedOn" ? `lvct-org-draft-error-${entry.orgDocId}` : undefined} disabled={profileBusy || Boolean(entry.attempted)} /></label>
                                <label class="lvct-form__item"><span>{text("c3_1252_contacts_0092", "结束日期")}</span><input class="b3-text-field fn__block" type="date" bind:value={entry.leftOn} data-org-field="leftOn" aria-invalid={entry.errorField === "leftOn"} aria-describedby={entry.errorField === "leftOn" ? `lvct-org-draft-error-${entry.orgDocId}` : undefined} disabled={profileBusy || entry.status === "active" || Boolean(entry.attempted)} /></label>
                                <label class="lvct-form__item"><span>{text("c3_1252_contacts_0093", "自定义状态")}</span><input class="b3-text-field fn__block" maxlength="40" bind:value={entry.statusLabel} data-org-field="statusLabel" aria-invalid={entry.errorField === "statusLabel"} aria-describedby={entry.errorField === "statusLabel" ? `lvct-org-draft-error-${entry.orgDocId}` : undefined} disabled={profileBusy || Boolean(entry.attempted)} placeholder="例如：兼职、社团骨干、休学" /></label>
                                <label class="lvct-form__item"><span>{text("c3_1252_contacts_0094", "成员备注")}</span><input class="b3-text-field fn__block" maxlength="240" bind:value={entry.note} data-org-field="note" aria-invalid={entry.errorField === "note"} aria-describedby={entry.errorField === "note" ? `lvct-org-draft-error-${entry.orgDocId}` : undefined} disabled={profileBusy || Boolean(entry.attempted)} placeholder="仅记录这段组织经历" /></label>
                                </div>
                            </details>
                            {#if entry.error}<p class="lvct-form__error lvct-person-edit__org-error" id={`lvct-org-draft-error-${entry.orgDocId}`} tabindex="-1" role="alert">{entry.error}</p>{/if}
                            {#if entry.archived}<p class="ft__smaller ft__on-surface">{text("c3_1252_contacts_0095", "组织已归档，只能补录历史经历。")}</p>{/if}
                            {#if entry.attempted}<p class="ft__smaller ft__on-surface">{text("c3_1252_contacts_0096", "原输入已保留，请点击底部“保存”核实并重试；已确认的经历不会重复添加。")}</p>{/if}
                        </div>
                    {/each}
                    {#if orgMemberships.length > 0}
                        <div class="lvct-person-edit__org-list">
                            <h5>{text("c3_1252_contacts_0097", "已有组织经历")}</h5>
                            {#each orgMemberships as membership (membership.id)}
                                <div class="lvct-person-edit__org-item">
                                    <div class="fn__flex-1">
                                        <strong>{membership.orgName}</strong>
                                        <span class="ft__smaller ft__on-surface"> · {affiliationLabel(membership.affiliationKind ?? (membership.orgName === "家庭" ? "family" : undefined))}</span>
                                        <span class="lvct-chip {membership.status === "former" ? "lvct-chip--muted" : "lvct-chip--success"}">{orgMembershipStatusLabel({ ...membership, affiliationKind: membership.affiliationKind ?? (membership.orgName === "家庭" ? "family" : undefined) })}</span>
                                        {#if membership.removed}<span class="lvct-chip lvct-bucket--stale">{text("c3_1252_contacts_0098", "组织已移除")}</span>
                                        {:else if membership.archived}<span class="lvct-chip lvct-bucket--stale">{text("c3_1252_contacts_0099", "组织已归档")}</span>{/if}
                                        {#if membership.reachable === false}<span class="lvct-chip lvct-bucket--stale">{text("c3_1252_contacts_0100", "组织待核实")}</span>{/if}
                                        {#if membership.department}<span class="ft__smaller"> · {membership.department}</span>{/if}
                                        {#if membership.title}<span class="ft__smaller"> · {membership.title}</span>{/if}
                                        {#if membership.joinedOn || membership.leftOn}<span class="ft__smaller ft__on-surface"> · {membership.joinedOn || "未知"} – {membership.leftOn || "至今"}</span>{/if}
                                        {#if membership.note}<span class="ft__smaller ft__on-surface" title={membership.note}> · {membership.note}</span>{/if}
                                    </div>
                                    {#if onUpdateOrgMembership}<button type="button" class="b3-button b3-button--text" onclick={() => startEditMembership(membership)} disabled={profileBusy || profileLoading || membership.removed}>{text("c3_1252_contacts_0101", "编辑")}</button>{/if}
                                    {#if !membership.removed}<button type="button" class="b3-button b3-button--text" onclick={() => addOrgDraft({ docId: membership.orgDocId, name: membership.orgName, archived: membership.archived }, true)} disabled={profileBusy || profileLoading || selectedOrgIds.includes(membership.orgDocId)}>{text("c3_1252_contacts_0102", "补录历史")}</button>{/if}
                                    {#if onRemoveOrgMembership}<button type="button" class="b3-button b3-button--cancel" onclick={() => void removeMembership(membership)} disabled={profileBusy || profileLoading || membership.removed || removingMembershipId === membership.id}>{text("c3_1252_contacts_0103", "删除")}</button>{/if}
                                    {#if membership.removed}<span class="ft__smaller ft__on-surface">{text("c3_1252_contacts_0104", "组织已移除；恢复组织后才能维护这段经历。")}</span>{/if}
                                </div>
                                {#if editingMembershipId === membership.id}
                                    <div class="lvct-form__grid lvct-person-edit__org-edit">
                                        <label class="lvct-form__item"><span>{text("c3_1252_contacts_0080", "归属分类")}</span><select class="b3-select fn__block" bind:value={editingOrgKind} disabled={profileBusy || Boolean(editingAttemptedInput)}><option value="work">{text("c3_1252_contacts_0081", "工作单位")}</option><option value="education">{text("c3_1252_contacts_0082", "学校")}</option><option value="family">{text("c3_1252_contacts_0083", "家庭")}</option><option value="unspecified">{text("c3_1252_contacts_0084", "其他组织")}</option></select></label>
                                        <label class="lvct-form__item"><span>{text("c3_1252_contacts_0085", "当前状态")}</span><select class="b3-select fn__block" value={editingOrgStatus} onchange={(event) => changeEditingOrgStatus(event.currentTarget.value as OrgMembershipStatus)} disabled={profileBusy || Boolean(editingAttemptedInput)}><option value="active" disabled={membership.archived}>{text("c3_1252_contacts_0086", "当前归属")}</option><option value="former">{text("c3_1252_contacts_0087", "已离开/毕业")}</option></select></label>
                                        <label class="lvct-form__item"><span>{text("c3_1252_contacts_0093", "自定义状态")}</span><input class="b3-text-field fn__block" maxlength="40" bind:value={editingOrgStatusLabel} disabled={profileBusy || Boolean(editingAttemptedInput)} placeholder="例如：实习、兼职、休学" /></label>
                                        <label class="lvct-form__item"><span>{text("orgMemberNote", "成员备注")}</span><input class="b3-text-field fn__block" maxlength="240" bind:value={editingOrgNote} disabled={profileBusy || Boolean(editingAttemptedInput)} placeholder={text("orgMemberNotePlaceholder", "仅记录这段组织经历")} /></label>
                                        <label class="lvct-form__item"><span>{text("c3_1252_contacts_0089", "部门/院系")}</span><input class="b3-text-field fn__block" bind:value={editingOrgDepartment} disabled={profileBusy || Boolean(editingAttemptedInput)} /></label>
                                        <label class="lvct-form__item"><span>{text("c3_1252_contacts_0090", "职位/身份")}</span><input class="b3-text-field fn__block" bind:value={editingOrgTitle} disabled={profileBusy || Boolean(editingAttemptedInput)} /></label>
                                        <label class="lvct-form__item"><span>{text("c3_1252_contacts_0091", "开始日期")}</span><input class="b3-text-field fn__block" type="date" bind:value={editingOrgJoinedOn} disabled={profileBusy || Boolean(editingAttemptedInput)} /></label>
                                        <label class="lvct-form__item"><span>{text("c3_1252_contacts_0092", "结束日期")}</span><input class="b3-text-field fn__block" type="date" bind:value={editingOrgLeftOn} disabled={profileBusy || Boolean(editingAttemptedInput) || editingOrgStatus === "active"} /></label>
                                        <div class="lvct-form__actions"><button type="button" class="b3-button b3-button--text" onclick={() => void saveEditMembership()} disabled={profileBusy}>{text("c3_1252_contacts_0105", "保存")}</button><button type="button" class="b3-button b3-button--cancel" onclick={cancelEditMembership} disabled={profileBusy}>{text("c3_1252_contacts_0106", "取消")}</button></div>
                                    </div>
                                {/if}
                            {/each}
                        </div>
                    {/if}
                {/if}
                {#each membershipReports as report, index (index)}
                    <OrgMembershipResult {report} {i18n} />
                {/each}
                {#if recoveredMemberships.length}<p role="status">{text("c3_1252_contacts_0107", "已重读核实：")}{recoveredMemberships.join("、")}{text("c3_1252_contacts_0108", "。成员事实已保留；双链状态请到设置 → 数据与字段 → 组织成员双链核对。")}</p>{/if}
                {#if profileError}
                    <p class="lvct-form__error" role="alert">{profileError}</p>
                    <button type="button" class="b3-button b3-button--outline" onclick={() => void loadProfileEditor(true)} disabled={profileBusy || profileLoading}>
                        {profileLoading ? "重新读取中…" : "重新读取资料"}
                    </button>
                {/if}
                {#if profileMessage}<p role="status">{profileMessage}</p>{/if}
            {/if}
                {/if}
            </section>
            {#if profileSupported && !profileLoading}
                {#if !person.isSelf && onLoadRelationshipLabels && onSaveRelationshipLabels}
                    <section class="lvct-person-edit__group lvct-person-edit__group--relation" aria-labelledby="lvct-person-edit-relation-title">
                        <b id="lvct-person-edit-relation-title" class="lvct-person-edit__group-title">{text("c3_1254_contacts_groupRelationLabels", "关系与称谓")}</b>
                        <label class="lvct-form__item">
                            <span>{text("c3_1252_contacts_0075", "与我的关系（多个称谓用顿号分隔）")}</span>
                            <input class="b3-text-field fn__block" type="text" maxlength="1600" bind:value={relationshipDraft} disabled={profileBusy} placeholder="例如：同事、朋友" />
                        </label>
                    </section>
                {/if}
            {/if}
        </div>
    {/if}
            <section class="lvct-person-edit__group lvct-person-edit__region" aria-labelledby="lvct-person-edit-region-title">
                <b id="lvct-person-edit-region-title" class="lvct-person-edit__group-title">{text("c3_1254_contacts_groupBirthdayRegion", "生日、地区与网站")}</b>
                <div class="lvct-form__grid">
                    <div class="lvct-form__item" bind:this={birthdayField}>
                        <span>{text("formBirthday", "生日")}</span>
                        <BirthdayField label={text("formBirthday", "生日")} value={draft.birthday} isLunar={draft.isLunar} lunarLeap={Boolean(draft.lunarLeap)} invalid={Boolean(fieldErrors.birthday)} describedBy={fieldErrors.birthday ? "lvct-person-edit-birthday-error" : undefined} disabled={running} onValueChange={(value) => { draft.birthday = value; clearFieldError("birthday"); }} onModeChange={(isLunar) => { draft.isLunar = isLunar; clearFieldError("birthday"); }} onLeapChange={(lunarLeap) => { draft.lunarLeap = lunarLeap; clearFieldError("birthday"); }} />
                        {#if fieldErrors.birthday}<small id="lvct-person-edit-birthday-error" class="lvct-form__error" role="alert">{fieldErrors.birthday}</small>{/if}
                    </div>
                    <label class="lvct-form__item">
                        <span>{text("formWebsite", "网站")}</span>
                        <input class="b3-text-field fn__block" type="url" bind:value={draft.website} disabled={running} />
                    </label>
                </div>
                {#if onSaveChannels}
                    <div class="lvct-person-edit__locations" style="display: flex; flex-direction: column; gap: 10px;">
                        <label class="lvct-form__item">
                            <span>{multipleAddressChannels ? text("formPrimaryDetailedAddress", "主详细地址（当前主地址）") : text("formDetailedAddress", "详细地址（街道 / 门牌，选填）")}</span>
                            <input
                                class="b3-text-field fn__block"
                                type="text"
                                maxlength="200"
                                placeholder={text("formDetailedAddressPlaceholder", "可直接录入详细街道/门牌，保存后与详情页地址渠道同源")}
                                bind:value={addressDraft}
                                oninput={handleAddressDraftInput}
                                disabled={running}
                            />
                            {#if multipleAddressChannels}
                                <small class="lvct-form__hint">{text("formPrimaryDetailedAddressHint", "此处只编辑当前主地址；更多地址可在详情页管理。")}</small>
                            {/if}
                            {#if channelsReadFailed}
                                <small class="lvct-form__hint lvct-text-danger" role="alert">{text("c3_1252_contacts_0072", "通讯条目读取失败，地址保存已禁用；请关闭重开后重试。")}</small>
                            {/if}
                        </label>
                        <AmapAddressAssist
                            {i18n}
                            enabled={amapEnabled}
                            city={residentDraft?.cityName ?? ""}
                            disabled={running}
                            onPick={handleAmapAddressPick}
                        />
                    </div>
                {/if}
                {#if onSaveLocations}
                    <div class="lvct-person-edit__locations" style="display: flex; flex-direction: column; gap: 10px;">
                        {#if locationsReadFailed}
                            <small class="lvct-form__hint lvct-text-danger" role="alert">{text("c3_1252_contacts_0073", "常住地/籍贯读取失败，保存已禁用；请关闭重开后重试。")}</small>
                        {/if}
                        <RegionPicker kind="resident" label="常住地（同城匹配依据）" value={residentDraft} people={regionUsagePeople} disabled={running} onChange={(next) => (residentDraft = next)} />
                        <RegionPicker kind="hometown" label="籍贯 / 老家（用于同乡人脉）" value={hometownDraft} people={regionUsagePeople} disabled={running} onChange={(next) => (hometownDraft = next)} />
                    </div>
                {/if}
            </section>
        </div>
    </details>

    {#if errorText}
        <!-- D-35：读屏即时播报 + 焦点迁移 -->
        <div class="lvct-form__error" role="alert" tabindex="-1" bind:this={errorEl}>{errorText}</div>
    {/if}

    <div class="lvct-form__actions">
        <button class="b3-button b3-button--cancel" onclick={() => guardedClose(onClose)} disabled={running || noteExtractBusy}>{text("formCancel", "取消")}</button>
        {#if failedFields.length > 0}
            <button class="b3-button b3-button--outline" onclick={retryFailed} disabled={running || noteExtractBusy || profileBusy || creatingOrganization || (profileSupported && profileLoading) || !groupValid}>{text("formRetryFailed", "核实并重试未完成字段")}</button>
        {/if}
        <button class="b3-button b3-button--primary" onclick={submit} disabled={running || noteExtractBusy || profileBusy || creatingOrganization || (profileSupported && profileLoading) || !groupValid}>
            {running ? text("formSaving", "保存中…") : text("formSave", "保存")}
        </button>
    </div>
    <p class="ft__smaller ft__on-surface lvct-form__hint">{text("formEditHint", "留空将清除该字段；如需修改姓名，重命名对应的人物文档即可。")} · Ctrl/⌘+Enter</p>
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
    .lvct-person-edit__profile {
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 12px);
        box-shadow: 0 1px 3px rgba(28, 24, 21, 0.02);
        padding: 12px 14px;
        margin-bottom: 12px;
    }
    .lvct-person-edit__org-draft {
        border: 1px solid var(--lvct-border-subtle);
        border-radius: var(--lvct-r-card, 12px);
        box-shadow: 0 1px 3px rgba(28, 24, 21, 0.02);
        padding: 12px;
        margin: 12px 0;
        min-width: 0;
    }
    .lvct-person-edit__org-draft-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
    .lvct-person-edit__org-draft-head strong { min-width: 0; overflow-wrap: anywhere; }
    .lvct-person-edit__org-draft-head button { flex-shrink: 0; }
    .lvct-person-edit__org-confirm {
        padding: 12px;
        margin-top: 8px;
        border: 1px solid var(--lvct-accent);
        border-radius: var(--lvct-r-card, 12px);
        background: var(--lvct-bg-surface);
    }
    .lvct-person-edit__org-item {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 6px 10px;
        border-radius: var(--lvct-r-card, 10px);
        background: var(--lvct-bg-surface);
        margin-bottom: 6px;
    }
    .lvct-person-edit__org-item .b3-button--cancel {
        opacity: 0.6;
        transition: opacity var(--lvct-dur-fast) var(--lvct-ease);
    }
    .lvct-person-edit__org-item .b3-button--cancel:hover,
    .lvct-person-edit__org-item .b3-button--cancel:focus-visible {
        opacity: 1;
    }
    @media (hover: none) {
        .lvct-person-edit__org-item .b3-button--cancel {
            opacity: 1;
        }
    }
    .lvct-person-edit__org-more { margin-top: 8px; }
    .lvct-person-edit__org-more summary { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-height: 40px; cursor: pointer; }
    .lvct-person-edit__org-more summary::before { content: "▸"; color: var(--lvct-accent-text); }
    .lvct-person-edit__org-more[open] summary::before { content: "▾"; }
    .lvct-person-edit__org-more summary:focus-visible { outline: 2px solid var(--lvct-accent); border-radius: 4px; }
    .lvct-person-edit__org-more summary small { font-size: 12px; }
    .lvct-person-edit__org-more[open] summary { margin-bottom: 8px; }
    .lvct-person-edit__org-draft :global(.lvct-form__grid) { margin-bottom: 0; }
    .lvct-person-edit__core { display: flex; flex-direction: column; gap: var(--lvct-sp-3); min-width: 0; }
    .lvct-person-edit__name-value { min-height: 36px; display: flex; align-items: center; font-weight: 600; color: var(--lvct-text-1); overflow-wrap: anywhere; }
    .lvct-person-edit__tags { grid-column: 1 / -1; }
    .lvct-person-edit__note textarea { min-height: 72px; resize: vertical; }
    .lvct-person-edit__more-summary { min-height: 44px; }
    .lvct-person-edit__more-body { gap: 12px; }
    .lvct-person-edit__group { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .lvct-person-edit__group + .lvct-person-edit__group { padding-top: 12px; border-top: 1px solid var(--lvct-border-hairline, var(--lvct-border-subtle)); }
    .lvct-person-edit__group-title { font-size: 13px; font-weight: 600; color: var(--lvct-text-1); overflow-wrap: anywhere; }
    .lvct-person-edit__quick-org { display: flex; flex-direction: column; gap: 8px; min-width: 0; margin-top: 0; }
</style>
