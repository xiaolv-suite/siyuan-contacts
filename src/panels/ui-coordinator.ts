import { isImeComposing } from "../libs/core/lv-ime";
/**
 * 界面弹窗、菜单与罗盘 UI 交互协调器 (uiCoordinatorMethods)
 *
 * 封装 LvContactsPlugin 的所有 UI 交互、弹窗挂载、右键菜单与罗盘集成，
 * 协助 src/index.ts 彻底微内核化。
 */

import { getActiveEditor, openMobileFileById, openTab, Dialog } from "siyuan";
import { mount, unmount } from "svelte";
import { svelteDialog } from "../libs/dialog";
import { dialogEscapeScope } from "../libs/dialog-escape-scope";
import { openSiYuanDocument, openDocumentContextMenu, type OpenDocOptions } from "../libs/open-document";
import { parseContactText } from "../domain/quick-fill";
import { resolveRecognizeTarget } from "../services/capture";
import { extractRecognizeTextFromDoc } from "../services/recognize-document";
import { contactMenuLabels } from "./menu-labels";
import { t as runtimeText, t as tx, tError } from "../shared/i18n-runtime";
import { invalidateRoster } from "../services/roster";
import { resolvePortalRoot } from "../libs/core/lv-window-bus";
import { parseOccupationQuickInputWithDictionary } from "../services/occupations";
import { bindDocMirrorTypingListeners, unbindDocMirrorTypingListeners } from "../services/doc-mirror";
import { disposeActiveCloseGuards } from "../components/close-guard";
import { createLifecycleToken, LIFECYCLE_CONTEXT, type LifecycleToken } from "../domain/lifecycle";
import { emitDataChanged, requestWorkbenchNavigation } from "../libs/data-events";
import { translateText } from "../domain/translation";
import { mergeFactsWithoutDuplicates } from "../domain/note-fact-extract";
import { loadInteractionStore } from "../data/interactions";
import { pruneExpiredTrashAndPersist } from "../data/trash";
import { interactionTypeLabel } from "../domain/interactions";
import { lvAutomation, lvLaunchpad, lvNotify, lvTicker, type LvSearchResultItem } from "../libs/lv-notice-kit";
import { requestErrorMessage } from "../shared/error-presenter";
import type { ContactSummary, ContactDraft } from "../domain/person";
import { emptyDraft } from "../domain/person";
import { upsertAddressChannel, upsertPhoneChannels } from "../domain/person-channels";
import { channelPreciseCoords } from "../domain/amap-search";
import { matchesContactQuery, findMatchedKinshipMembers, scoreOmniResult } from "../domain/contact-search";
import { pickDefaultQuickRecordPerson } from "../domain/quick-record-default";
import type { WorkbenchView } from "../types";
import { buildSelectionInteractionPayload, restoreFocusToEditor, shouldSkipDailyNoteSyncForSelection } from "../domain/selection-resolver";
import { fetchDocMarkdown, inspectSelectionSourceContext } from "../api/blocks";
import QuickRecordDialog from "../components/people/QuickRecordDialog.svelte";
import ContactPickerModal from "../components/people/ContactPickerModal.svelte";
import LazyContactsLowFreq from "../components/LazyContactsLowFreq.svelte";
import WorkbenchRoot from "../components/WorkbenchRoot.svelte";

const TAB_TYPE = "workbench";
/** 整篇文档识别节流：同一插件实例对同一文档同时只跑一次提取，避免连点重复请求。 */
const wholeDocRecognizeInFlight = new WeakMap<object, Set<string>>();

export interface QuickFillPatch {
    name?: string;
    phone?: string;
    email?: string;
    wechat?: string;
    website?: string;
    birthday?: string;
    isLunar?: boolean;
    lunarLeap?: boolean;
    group?: string;
    tagsAppend: string[];
}

function notify(msg: string, timeout = 3000, type: "info" | "error" = "info"): void {
    if (type === "error") {
        lvNotify.card({
            source: runtimeText("appName", "小驴人脉"),
            title: runtimeText("ui.notifyTitle", "小驴人脉提示"),
            message: msg,
            level: "error",
            duration: Math.max(timeout, 6000),
        });
    } else {
        lvNotify.capsule({
            source: runtimeText("appName", "小驴人脉"),
            message: msg,
            duration: timeout,
        });
    }
}

function extractProtyleRootId(editor: Element): string {
    const titleEl = editor.querySelector(".protyle-title[data-node-id]");
    const rootId = titleEl?.getAttribute("data-node-id");
    if (rootId) return rootId;
    const blockEl = editor.querySelector(".protyle-wysiwyg > [data-node-id]");
    const blockRootId = blockEl?.getAttribute("data-node-id");
    return blockRootId || "";
}

function visibleEditorRootId(): string {
    const activeEditors = document.querySelectorAll(".layout__wnd--active .protyle:not(.fn__none)");
    for (const editor of activeEditors) {
        const rootId = extractProtyleRootId(editor);
        if (rootId) return rootId;
    }
    const editors = document.querySelectorAll(".protyle:not(.fn__none)");
    for (const editor of editors) {
        const rootId = extractProtyleRootId(editor);
        if (rootId) return rootId;
    }
    return "";
}

export function readSelectionWithin(scope: HTMLElement): string {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return "";
    const anchor = selection.anchorNode;
    if (!anchor || !scope.contains(anchor)) return "";
    return selection.toString().trim();
}

export const uiCoordinatorMethods = {
    /** 打开受控宿主弹窗 */
    openOwnedDialog(this: any, args: Parameters<typeof svelteDialog>[0]): () => void {
        if (!this.isLifecycleActive()) return () => {};
        const dialogToken = createLifecycleToken(this.lifecycleToken);
        const props = { ...args.props };
        const guardLateCallbacks = (bag: Record<string, any>): void => {
            for (const name of ["onSaved", "onCreated", "onChanged", "onSaveExtended"]) {
                const callback = bag[name];
                if (typeof callback === "function") {
                    bag[name] = (...values: unknown[]) => {
                        if (dialogToken.isAlive()) return callback(...values);
                    };
                }
            }
        };
        guardLateCallbacks(props);
        // 低频分包宿主把真实组件 props 收在 props.props 内，同样需要生命周期守卫。
        if (props.props && typeof props.props === "object") {
            props.props = { ...props.props };
            guardLateCallbacks(props.props);
        }
        let closed = false;
        const owned = svelteDialog({
            ...args,
            props,
            callback: () => {
                if (closed) return;
                closed = true;
                dialogToken.invalidate();
                this.ownedDialogDisposers.delete(dispose);
                args.callback?.();
            },
        });
        const dispose = () => {
            if (!closed) owned.close();
        };
        this.ownedDialogDisposers.add(dispose);
        return dispose;
    },

    async openContactPicker(
        this: any,
        options: { title?: string; selectedDocId?: string } = {},
    ): Promise<ContactSummary | null> {
        if (!this.isLifecycleActive() || !this.settings) return null;
        const people = (await this.listContacts()).filter((p: ContactSummary) => !p.isSelf);
        return await new Promise<ContactSummary | null>((resolve) => {
            let settled = false;
            const settle = (value: ContactSummary | null) => {
                if (settled) return;
                settled = true;
                resolve(value);
            };
            const close = this.openOwnedDialog({
                title: options.title?.trim() || runtimeText("ui.pickerTitle", "选择联系人"),
                width: this.isMobile ? "96vw" : "460px",
                component: ContactPickerModal,
                props: {
                    people,
                    i18n: this.i18n,
                    initialDocId: options.selectedDocId ?? "",
                    title: options.title?.trim() || runtimeText("ui.pickerTitle", "选择联系人"),
                    onSelect: (person: ContactSummary | null) => {
                        settle(person);
                        close();
                    },
                    onCancel: () => {
                        settle(null);
                        close();
                    },
                },
                callback: () => settle(null),
            });
        });
    },

    captureFromCurrentNote(this: any): void {
        if (!this.isLifecycleActive()) return;
        const editor = getActiveEditor(true);
        const rootId = editor?.protyle?.block?.rootID || visibleEditorRootId();
        if (!rootId) {
            notify(tx("toast.openNoteFirst", "请先打开一篇笔记再捕获人员"), 3000);
            return;
        }
        this.openCaptureDialog(rootId);
    },

    openCaptureDialog(this: any, docId: string): void {
        if (!this.isLifecycleActive()) return;
        if (!this.settings) {
            notify(tx("toast.workspaceNotReady", "请先完成人脉工作空间初始化"), 3000);
            return;
        }
        this.openOwnedDialog({
            title: runtimeText("ui.captureDialogTitle", "从笔记捕获人脉"),
            width: "560px",
            component: LazyContactsLowFreq,
            props: { name: "capture", loadingTitle: "正在加载笔记捕获…", props: { facade: this, i18n: this.i18n, docId } },
        });
    },

    /**
     * CT-04：右键菜单「识别资料（整篇文档）」入口。
     * 先显示可取消的进度提示，再异步走内核 exportMdContent API 提取文本（不再同步 cloneNode+innerText 卡住主线程），
     * 完成后交给 openRecognizeDialog；取消/卸载后不再打开弹窗，也不产生任何写入。
     */
    async recognizeWholeDocument(this: any, rootDocId: string): Promise<void> {
        const lifecycleToken = this.lifecycleToken;
        if (!this.isLifecycleActive(lifecycleToken)) return;
        if (!this.settings) {
            notify(tx("toast.workspaceNotReady", "请先完成人脉工作空间初始化"), 3000);
            return;
        }
        let inFlight = wholeDocRecognizeInFlight.get(this);
        if (!inFlight) {
            inFlight = new Set<string>();
            wholeDocRecognizeInFlight.set(this, inFlight);
        }
        if (inFlight.has(rootDocId)) return;
        inFlight.add(rootDocId);

        const controller = typeof AbortController === "function" ? new AbortController() : null;
        let cancelled = false;
        let progressId = "";
        const dismissProgress = () => {
            if (!progressId) return;
            const id = progressId;
            progressId = "";
            try { lvNotify.dismiss(id); } catch {}
        };
        const cancel = () => {
            if (cancelled) return;
            cancelled = true;
            try { controller?.abort(); } catch {}
            dismissProgress();
        };
        progressId = lvNotify.capsule({
            source: runtimeText("appName", "小驴人脉"),
            message: this.i18n?.["toast.recognizeDocReading"] ?? "正在读取整篇文档资料…",
            duration: 0,
            immediate: true,
            archive: false,
            action: {
                label: this.i18n?.["toast.recognizeDocCancel"] ?? "取消",
                onClick: cancel,
            },
        });

        let extraction: Awaited<ReturnType<typeof extractRecognizeTextFromDoc>>;
        try {
            extraction = await extractRecognizeTextFromDoc(rootDocId, fetchDocMarkdown, controller ? { signal: controller.signal } : undefined);
        } catch (error) {
            if (!cancelled && this.isLifecycleActive(lifecycleToken)) {
                const message = (this.i18n?.["toast.recognizeDocReadFailed"] ?? "读取整篇文档失败：${err}（原文未做任何修改）")
                    .replace("${err}", requestErrorMessage(error));
                notify(message, 6000, "error");
            }
            return;
        } finally {
            dismissProgress();
            inFlight.delete(rootDocId);
        }
        if (cancelled || extraction.cancelled || !this.isLifecycleActive(lifecycleToken)) return;
        await this.openRecognizeDialog(extraction.text, rootDocId);
    },

    async openRecognizeDialog(this: any, rawText: string, rootDocId: string): Promise<void> {
        const lifecycleToken = this.lifecycleToken;
        if (!this.isLifecycleActive(lifecycleToken)) return;
        if (!this.settings) {
            notify(tx("toast.workspaceNotReady", "请先完成人脉工作空间初始化"), 3000);
            return;
        }
        const text = rawText.trim();
        if (!text) {
            notify(tx("toast.noRecognizableContent", "没有可识别的内容"), 3000);
            return;
        }
        const result = parseContactText(text);
        if (result.items.length === 0) {
            notify(tx("toast.noFillableFields", "未识别到可填充的资料字段（原文已保留，未做任何写入）"), 3000);
            return;
        }
        const resolution = await resolveRecognizeTarget(this.settings, rootDocId);
        if (!this.isLifecycleActive(lifecycleToken)) return;
        if (resolution.status === "failed") {
            notify(tx("toast.rosterReadFailed", "人脉名册读取失败，本次识别已取消（未做任何写入）；请稍后重新触发「识别资料」"), 6000);
            return;
        }
        const person = resolution.status === "bound" ? resolution.person : null;
        const existing = person
            ? { name: person.name, phone: person.phone, email: person.email, wechat: person.wechat, website: person.website, birthday: person.birthday, isLunar: person.isLunar, group: person.group, tags: person.tags }
            : { name: "", phone: "", email: "", wechat: "", website: "", birthday: "", group: "", tags: [] as string[] };
        const activeAnchor = (document.activeElement as HTMLElement | null) ?? null;
        const ownerDoc = activeAnchor?.ownerDocument ?? document;
        const container = ownerDoc.createElement("div");
        container.className = "lvct-dialog-root";
        resolvePortalRoot(activeAnchor).appendChild(container);
        const dialogToken = createLifecycleToken(lifecycleToken);
        let closed = false;
        let component: ReturnType<typeof mount> | null = null;
        const close = () => {
            if (closed) return;
            closed = true;
            dialogToken.invalidate();
            if (component) void unmount(component);
            component = null;
            container.remove();
            this.ownedDialogDisposers.delete(close);
        };
        this.ownedDialogDisposers.add(close);
        component = mount(LazyContactsLowFreq, {
            target: container,
            props: {
                name: "quick-fill",
                loadingTitle: "正在加载识别结果…",
                props: {
                    i18n: this.i18n,
                    existing,
                    initialResult: result,
                    initialText: rawText,
                    onApply: (patch: QuickFillPatch) => {
                        if (!this.isLifecycleActive(lifecycleToken) || !dialogToken.isAlive()) return;
                        close();
                        if (person) this.openPersonEditPrefilled(person, patch);
                        else this.openPersonCreatePrefilled(patch);
                    },
                    onClose: close,
                },
            },
        });
    },

    async openSelectionToInteraction(this: any, args: {
        rawText: string;
        rootId: string;
        protyleElement?: HTMLElement;
    }): Promise<void> {
        const lifecycleToken = this.lifecycleToken;
        if (!this.isLifecycleActive(lifecycleToken)) return;
        if (!this.settings) {
            notify(tx("toast.workspaceNotReady", "请先完成人脉工作空间初始化"), 3000);
            return;
        }

        const text = args.rawText.trim();
        if (!text) {
            notify(tx("toast.noSelectedInteraction", "没有选中的互动内容"), 3000);
            return;
        }

        const previousActive = typeof document !== "undefined" ? document.activeElement as HTMLElement | null : null;
        let rect: DOMRect | null = null;
        let blockId = args.rootId;
        const selection = typeof window !== "undefined" ? window.getSelection() : null;
        if (selection && selection.rangeCount > 0) {
            try {
                const range = selection.getRangeAt(0);
                rect = range.getBoundingClientRect();
                const anchor = selection.anchorNode;
                const anchorEl = anchor instanceof HTMLElement ? anchor : anchor?.parentElement;
                const blockEl = anchorEl?.closest<HTMLElement>("[data-node-id]");
                if (blockEl?.dataset?.nodeId) {
                    blockId = blockEl.dataset.nodeId;
                }
            } catch {}
        }

        let people: ContactSummary[] = [];
        try {
            people = await this.listContacts();
        } catch (err) {
            console.warn("[LvContacts] 读取名册失败", err);
        }
        if (!this.isLifecycleActive(lifecycleToken)) return;

        const isMobile = this.isMobile || lvLaunchpad.isMobileFrontend() || (typeof window !== "undefined" && window.innerWidth <= 640);
        const ownerDoc = previousActive?.ownerDocument ?? document;
        const container = ownerDoc.createElement("div");
        container.className = "lvct-dialog-root";
        resolvePortalRoot(previousActive).appendChild(container);

        let closed = false;
        let component: ReturnType<typeof mount> | null = null;
        const close = () => {
            if (closed) return;
            closed = true;
            if (component) void unmount(component);
            component = null;
            container.remove();
            this.ownedDialogDisposers.delete(close);
            restoreFocusToEditor(previousActive, args.protyleElement);
        };
        this.ownedDialogDisposers.add(close);

        component = mount(LazyContactsLowFreq, {
            target: container,
            props: {
                name: "selection-to-interaction",
                loadingTitle: "正在加载选区互动…",
                props: {
                i18n: this.i18n,
                initialText: text,
                blockId,
                people,
                isMobile,
                rect,
                onSave: async (payload: { person: ContactSummary; note: string; type: import("../domain/interactions").InteractionType; blockId?: string }) => {
                    if (!this.isLifecycleActive(lifecycleToken)) return;
                    try {
                        const occurredAt = Date.now();
                        const payloadData = buildSelectionInteractionPayload({
                            person: payload.person,
                            note: payload.note,
                            type: payload.type,
                            blockId: payload.blockId,
                            occurredAt,
                        });
                        const sourceCtx = await inspectSelectionSourceContext(
                            payloadData.blockId,
                            payloadData.personDocId,
                            args.rootId,
                            payload.person.name,
                        ).catch(() => ({ isDailyNoteDoc: false, isBacklinkBlock: false }));
                        const skipDailyNoteSync = shouldSkipDailyNoteSyncForSelection({
                            isDailyNoteDoc: sourceCtx.isDailyNoteDoc,
                            isBacklinkBlock: sourceCtx.isBacklinkBlock,
                            sourceText: args.rawText,
                            personDocId: payloadData.personDocId,
                        });

                        const outcome = await this.recordInteraction(
                            payloadData.personDocId,
                            payloadData.note,
                            payloadData.type,
                            {
                                occurredAt: payloadData.occurredAt,
                                externalRef: payloadData.externalRef,
                                source: "manual",
                                ...(skipDailyNoteSync ? { skipDailyNoteSync: true } : {}),
                            },
                        );

                        if (outcome && outcome.recorded === false) {
                            lvNotify.capsule({
                                source: runtimeText("appName", "小驴人脉"),
                                message: runtimeText("toast.selectionInteractionDuplicate", "该代码块/选区已记录过与「{name}」的互动，未重复写入", { name: payload.person.name }),
                                level: "info",
                            });
                            close();
                            return;
                        }

                        lvLaunchpad.haptic(10);
                        close();
                    } catch (err) {
                        const msg = requestErrorMessage(err);
                        lvNotify.card({
                            source: runtimeText("appName", "小驴人脉"),
                            title: runtimeText("ui.recordInteractionFailedTitle", "记录互动失败"),
                            message: runtimeText("toast.recordInteractionFailed", "未能保存互动：{err}", { err: msg }),
                            level: "error",
                        });
                        throw err;
                    }
                },
                onClose: close,
                },
            },
        });
    },

    openCreateOrganizationForContact(this: any, initialName?: string): Promise<void | { docId: string; name: string }> {
        if (!this.isLifecycleActive()) return Promise.resolve();
        if (typeof document !== "undefined" && document.querySelector(".lvct-workbench")) {
            return new Promise((resolve) => {
                window.dispatchEvent(new CustomEvent("lvct-workbench-create-organization", {
                    detail: { facade: this, returnToContact: true, initialName, completion: resolve },
                }));
            });
        }
        return new Promise((resolve) => {
            let settled = false;
            const finish = (created?: { docId: string; name: string }) => {
                if (settled) return;
                settled = true;
                resolve(created);
            };
            this.openOwnedDialog({
                title: runtimeText("ui.newOrgDialogTitle", "新建组织"),
                width: "760px",
                component: LazyContactsLowFreq,
                props: { name: "contact-organization", loadingTitle: "正在加载新建组织…", props: { facade: this, initialName, onCreated: finish } },
                callback: () => finish(),
            });
        });
    },

    openPersonEditDialog(
        this: any,
        person: ContactSummary,
        options: {
            title?: string;
            width?: string;
            initialPatch?: Partial<ContactDraft>;
            onSaved?: () => void;
        } = {},
    ): void {
        const lifecycleToken = this.lifecycleToken;
        if (!this.isLifecycleActive(lifecycleToken)) return;
        if (!this.settings) return;
        this.openOwnedDialog({
            title: options.title ?? runtimeText("ui.editPersonTitle", "编辑资料 · {name}", { name: person.name }),
            width: options.width ?? "620px",
            component: LazyContactsLowFreq,
            props: {
                name: "person-edit",
                props: {
                    settings: this.settings,
                    i18n: this.i18n,
                    person,
                    initialPatch: options.initialPatch,
                    onLoadPeople: () => this.listContacts(),
                    onLoadRelationshipLabels: (docId: string) => this.loadPersonRelationshipLabels(docId),
                    onSaveRelationshipLabels: (docId: string, selfDocId: string, labels: string[], expected: any) =>
                        this.savePersonRelationshipLabels(docId, selfDocId, labels, expected),
                    onLoadOrgMemberships: (docId: string) => this.listPersonOrgMemberships(docId),
                    onLoadOrgCandidates: async () => (await this.listOrganizations()).map((org: any) => ({ docId: org.docId, name: org.name, archived: org.archived })),
                    onCreateOrganization: (initialName?: string) => this.openCreateOrganizationForContact(initialName),
                    onAddOrgMembership: (personDocId: string, orgDocId: string, extra?: any) =>
                        this.addOrganizationMember(orgDocId, personDocId, extra),
                    onUpdateOrgMembership: (membershipId: string, patch: any, expected?: any) =>
                        this.updateOrganizationMember(membershipId, patch, expected),
                    onRemoveOrgMembership: (membershipId: string, expected?: any) =>
                        this.removeOrganizationMember(membershipId, expected),
                    onLoadLocations: this.loadPersonLocations ? (docId: string) => this.loadPersonLocations(docId) : undefined,
                    onSaveLocations: this.savePersonLocations ? (docId: string, locations: any) => this.savePersonLocations(docId, locations) : undefined,
                    onLoadChannels: this.loadPersonChannels ? (docId: string) => this.loadPersonChannels(docId) : undefined,
                    onSaveChannels: this.savePersonChannels ? (docId: string, channels: any) => this.savePersonChannels(docId, channels) : undefined,
                    amapEnabled: this.viewPreferences?.amapAddressSearchEnabled ?? false,
                    onLoadLightweightOrgs: this.loadPersonLightweightOrgs ? (docId: string) => this.loadPersonLightweightOrgs(docId) : undefined,
                    onSaveLightweightOrgs: this.savePersonLightweightOrgs ? (docId: string, items: any) => this.savePersonLightweightOrgs(docId, items) : undefined,
                    onLoadPersonNote: this.loadPersonNote ? (docId: string) => this.loadPersonNote(docId) : undefined,
                    onSavePersonNote: this.savePersonNote ? (docId: string, note: string, expected?: string) => this.savePersonNote(docId, note, expected) : undefined,
                    onLoadPersonFacts: this.loadPersonFacts ? (docId: string) => this.loadPersonFacts(docId) : undefined,
                    onSavePersonFacts: this.savePersonFacts ? (docId: string, items: any) => this.savePersonFacts(docId, items) : undefined,
                    onUpdatePersonFacts: this.updatePersonFacts ? (docId: string, mutator: any) => this.updatePersonFacts(docId, mutator) : undefined,
                },
                onSaved: () => {
                    if (this.isLifecycleActive(lifecycleToken)) {
                        emitDataChanged({ topics: ["people"], docIds: [person.docId] }, lifecycleToken);
                        options.onSaved?.();
                    }
                },
            },
        });
    },

    openPersonEditPrefilled(this: any, person: ContactSummary, patch: QuickFillPatch): void {
        const { tagsAppend, ...fields } = patch;
        const initialPatch: Partial<ContactDraft> = {
            ...fields,
            tags: [...new Set([...person.tags, ...tagsAppend])],
        };
        this.openPersonEditDialog(person, {
            title: runtimeText("ui.recognizeSupplementTitle", "识别资料 · 补充「{name}」", { name: person.name }),
            width: "560px",
            initialPatch,
        });
    },

    openPersonCreatePrefilled(this: any, patch: QuickFillPatch): void {
        const lifecycleToken = this.lifecycleToken;
        if (!this.isLifecycleActive(lifecycleToken)) return;
        if (!this.settings) return;
        const draft = emptyDraft();
        if (patch.name !== undefined) draft.name = patch.name;
        if (patch.phone !== undefined) draft.phone = patch.phone;
        if (patch.email !== undefined) draft.email = patch.email;
        if (patch.wechat !== undefined) draft.wechat = patch.wechat;
        if (patch.website !== undefined) draft.website = patch.website;
        if (patch.birthday !== undefined) draft.birthday = patch.birthday;
        draft.isLunar = Boolean(patch.isLunar);
        if (patch.group !== undefined) draft.group = patch.group;
        draft.tags = [...patch.tagsAppend];
        let closeDialog = () => {};
        closeDialog = this.openOwnedDialog({
            title: runtimeText("ui.recognizeNewContactTitle", "识别资料 · 新建联系人"),
            width: "560px",
            component: LazyContactsLowFreq,
            props: {
                name: "add-person",
                loadingTitle: "正在加载新建联系人…",
                props: {
                settings: this.settings,
                i18n: this.i18n,
                initial: draft,
                amapEnabled: this.viewPreferences?.amapAddressSearchEnabled ?? false,
                onLoadPeople: () => this.listContacts(),
                onLoadOrgCandidates: async () => (await this.listOrganizations()).map((org: any) => ({ docId: org.docId, name: org.name, archived: org.archived })),
                onCreateOrganization: (initialName?: string) => this.openCreateOrganizationForContact(initialName),
                onCreateSelfProfile: () => this.ensureSelfIdentity(),
                onLoadSelfCandidates: () => this.listContacts(),
                onPreviewSelfIdentityChange: (personItemId: string) => this.previewSelfIdentityChange(personItemId),
                onApplySelfIdentityChange: (preview: any) => this.applySelfIdentityChange(preview),
                onValidateExtended: async (details: any) => {
                    if (details.orgMemberships?.length) {
                        const organizations = await this.listOrganizations();
                        for (const membership of details.orgMemberships) {
                            const selected = organizations.find((org: any) => org.docId === membership.orgDocId);
                            if (!selected || (membership.orgStatus === "active" && selected.archived)) {
                                throw new Error(tError("personCreate.orgUnavailable", "组织 {orgId} 不可用；当前归属不能加入已归档组织，请重新读取并选择", { orgId: membership.orgDocId }));
                            }
                        }
                    }
                    if (details.relationshipLabels?.trim() && !(await this.loadSelfIdentity())) {
                        throw new Error(tError("self.requiredForCreateRelation", "请先在设置中指定“我”的档案，再创建并填写与我的关系称谓"));
                    }
                },
                onSaveExtended: async (person: ContactSummary, details: any) => {
                    if (details.orgMemberships?.length) {
                        const memberships = await this.listPersonOrgMemberships(person.docId);
                        for (const affiliation of details.orgMemberships) {
                            const same = (membership: any) => membership.orgDocId === affiliation.orgDocId
                                && membership.status === affiliation.orgStatus && membership.statusLabel === (affiliation.orgStatusLabel.trim() || undefined)
                                && membership.affiliationKind === affiliation.orgAffiliationKind && membership.department === affiliation.orgDepartment.trim()
                                && membership.title === affiliation.orgTitle.trim() && membership.joinedOn === affiliation.orgJoinedOn && membership.leftOn === affiliation.orgLeftOn
                                && (membership.note ?? "") === (affiliation.orgNote?.trim() ?? "");
                            if (memberships.some(same)) continue;
                            if (affiliation.orgStatus === "active" && memberships.some((membership: any) => membership.orgDocId === affiliation.orgDocId && membership.status === "active")) {
                                throw new Error(tError("personSave.orgAlreadyAffiliated", "组织 {orgId} 已有当前归属，请核对原记录；未覆盖它", { orgId: affiliation.orgDocId }));
                            }
                            await this.addOrganizationMember(affiliation.orgDocId, person.docId, {
                                department: affiliation.orgDepartment, title: affiliation.orgTitle, joinedOn: affiliation.orgJoinedOn,
                                leftOn: affiliation.orgLeftOn, status: affiliation.orgStatus,
                                statusLabel: affiliation.orgStatusLabel.trim(), affiliationKind: affiliation.orgAffiliationKind, note: affiliation.orgNote?.trim() ?? "",
                            });
                            memberships.push({ id: "", orgDocId: affiliation.orgDocId, orgName: "", department: affiliation.orgDepartment.trim(),
                                title: affiliation.orgTitle.trim(), joinedOn: affiliation.orgJoinedOn, leftOn: affiliation.orgLeftOn,
                                status: affiliation.orgStatus, statusLabel: affiliation.orgStatusLabel.trim() || undefined,
                                affiliationKind: affiliation.orgAffiliationKind, note: affiliation.orgNote?.trim() || undefined, archived: false, reachable: true });
                        }
                    }
                    if (details.relationshipLabels?.trim()) {
                        const identity = await this.loadSelfIdentity();
                        if (!identity) throw new Error(tError("self.requiredForSaveRelation", "请先在设置中指定“我”的档案，再保存与我的关系称谓"));
                        const labels = details.relationshipLabels.split(/[、,，\n]/).map((label: string) => label.trim()).filter(Boolean);
                        const current = await this.loadPersonRelationshipLabels(person.docId);
                        if (current.selfDocId !== identity.selfDocId || JSON.stringify(current.record?.labels ?? []) !== JSON.stringify(labels)) {
                            await this.savePersonRelationshipLabels(person.docId, identity.selfDocId, labels, current.record);
                        }
                    }
                    if (details.aliases?.trim()) {
                        const existingAliases = await this.listPersonAliases(person.docId);
                        const existing = new Set(existingAliases.map((alias: any) => alias.alias.trim().toLocaleLowerCase()));
                        const aliases = details.aliases.split(/[、,，\n]/).map((alias: string) => alias.trim()).filter(Boolean);
                        for (const alias of aliases) {
                            const key = alias.toLocaleLowerCase();
                            if (!existing.has(key)) {
                                await this.addPersonAlias(person.docId, alias);
                                existing.add(key);
                            }
                        }
                    }
                    if (details.locations && (details.locations.resident || details.locations.hometown) && this.savePersonLocations) {
                        await this.savePersonLocations(person.docId, details.locations);
                    }
                    if (details.phoneValues && details.phoneValues.length > 1 && this.loadPersonChannels && this.savePersonChannels) {
                        const currentChannels = await this.loadPersonChannels(person.docId);
                        await this.savePersonChannels(person.docId, upsertPhoneChannels(currentChannels, details.phoneValues));
                    }
                    if (details.address?.trim() && this.loadPersonChannels && this.savePersonChannels) {
                        const currentChannels = await this.loadPersonChannels(person.docId);
                        const resident = details.locations?.resident;
                        await this.savePersonChannels(person.docId, upsertAddressChannel(
                            currentChannels,
                            details.address,
                            resident ? channelPreciseCoords(resident, details.address) : null,
                        ));
                    }
                    if (details.lightweightOrgs?.length && this.savePersonLightweightOrgs) {
                        await this.savePersonLightweightOrgs(person.docId, details.lightweightOrgs);
                    }
                    if (details.occupations?.trim()) {
                        const parsed = await parseOccupationQuickInputWithDictionary(details.occupations);
                        if (parsed.errors.length) throw new Error(parsed.errors.join("；"));
                        if (parsed.items.length > 0) {
                            if (!this.savePersonOccupations) throw new Error("当前环境暂不支持保存职业／技能专长");
                            await this.savePersonOccupations(person.docId, parsed.items);
                        }
                    }
                    if (details.note?.trim()) {
                        const currentNote = await this.loadPersonNote(person.docId);
                        if (currentNote !== details.note.trim()) await this.savePersonNote(person.docId, details.note.trim(), currentNote);
                    }
                    const noteFactsToSave = details.noteFacts ?? [];
                    if (noteFactsToSave.length) {
                        if (typeof this.updatePersonFacts === "function") {
                            await this.updatePersonFacts(person.docId, (current: any) => mergeFactsWithoutDuplicates(current, noteFactsToSave));
                        } else if (typeof this.loadPersonFacts === "function" && typeof this.savePersonFacts === "function") {
                            const current = await this.loadPersonFacts(person.docId);
                            await this.savePersonFacts(person.docId, mergeFactsWithoutDuplicates(current, noteFactsToSave));
                        } else {
                            throw new Error(runtimeText("c3_1255_contacts_noteExtractUnsupported", "当前环境暂不支持保存提炼要点"));
                        }
                    }
                },
                onCreated: (person: ContactSummary, options?: { openDetail?: boolean }) => {
                    if (this.isLifecycleActive(lifecycleToken)) {
                        invalidateRoster();
                        emitDataChanged({ topics: ["people"], docIds: [person.docId] }, lifecycleToken);
                        const openDetail = () => {
                            if (!this.isLifecycleActive(lifecycleToken)) return;
                            requestWorkbenchNavigation(this, {
                                view: "people",
                                focus: { openDetailPerson: person, openDetailInitialTab: "records" },
                            }, lifecycleToken);
                            this.openWorkbench();
                        };
                        if (options?.openDetail) {
                            closeDialog();
                            openDetail();
                        } else {
                            lvNotify.capsule({
                                source: translateText(this.i18n, "tabTitle", "小驴人脉"),
                                message: translateText(this.i18n, "contactCreatedToast", "已新建联系人「{name}」", { name: person.name }),
                                level: "success",
                                duration: 4500,
                                action: {
                                    label: translateText(this.i18n, "viewDetailAction", "查看详情"),
                                    onClick: openDetail,
                                },
                            });
                        }
                    }
                },
                onClose: () => closeDialog(),
                },
            },
        });
    },

    openQuickRecordDialog(this: any, options: {
        currentPerson?: ContactSummary;
        people?: readonly ContactSummary[];
        defaultType?: any;
        defaultNote?: string;
        onSaved?: () => void;
    } = {}): void {
        const lifecycleToken = this.lifecycleToken;
        if (!this.isLifecycleActive(lifecycleToken) || !this.settings || !options.currentPerson) return;
        let closeOwned = () => {};
        const dispose = this.openOwnedDialog({
            title: runtimeText("ui.quickRecordDialogTitle", "记一笔互动"),
            width: "540px",
            component: QuickRecordDialog,
            props: {
                plugin: this,
                person: options.currentPerson,
                people: options.people,
                i18n: this.i18n,
                defaultType: options.defaultType,
                defaultNote: options.defaultNote,
                onSaved: () => {
                    options.onSaved?.();
                },
                onClose: () => closeOwned(),
            },
        });
        closeOwned = dispose;
    },

    /** D4：罗盘快捷栏「记人脉互动」直达快速记录弹层（默认选今日待联络/最近联系人，可搜索切换）。 */
    openLaunchpadQuickRecord(this: any): void {
        const lifecycleToken = this.lifecycleToken;
        if (!this.isLifecycleActive(lifecycleToken) || !this.settings) {
            this.openWorkbench();
            return;
        }
        void (async () => {
            let roster: ContactSummary[] = [];
            try {
                roster = await this.listContacts();
            } catch {
                roster = [];
            }
            if (!this.isLifecycleActive(lifecycleToken)) return;
            if (!roster.length) {
                lvNotify.capsule({
                    source: runtimeText("appName", "小驴人脉"),
                    message: runtimeText("toast.noContactsForQuickRecord", "暂无可选联系人，请先新增联系人后再记互动"),
                    level: "info",
                });
                this.openNewContactDialog();
                return;
            }
            let preferredDocIds: string[] = [];
            try {
                const data = await this.loadDashboard({ birthdayWindowDays: 7 });
                const actions = Array.isArray(data?.actions) ? data.actions : [];
                preferredDocIds = actions
                    .map((entry: any) => entry?.person?.docId)
                    .filter((docId: unknown): docId is string => typeof docId === "string" && docId.length > 0);
            } catch {
                preferredDocIds = [];
            }
            let recentInteractions: Record<string, { occurredAt?: number }> = {};
            try {
                recentInteractions = await this.loadRecentInteractions();
            } catch {
                recentInteractions = {};
            }
            if (!this.isLifecycleActive(lifecycleToken)) return;
            const defaultPerson = pickDefaultQuickRecordPerson(roster, preferredDocIds, recentInteractions);
            if (!defaultPerson) return;
            this.openQuickRecordDialog({ currentPerson: defaultPerson, people: roster });
        })();
    },

    openOrgManagerDialog(this: any, initialOrgDocId?: string, onCreated?: (docId: string) => void, onDone?: () => void): void {
        if (!this.isLifecycleActive()) return;
        this.openOwnedDialog({
            title: runtimeText("ui.orgManagerTitle", "组织管理"),
            width: "min(1080px, 96vw)",
            component: LazyContactsLowFreq,
            props: {
                name: "org-manager",
                props: {
                    facade: this,
                    initialOrgDocId,
                    onCreated,
                    onDone,
                },
            },
        });
    },

    openContactsView(this: any): void {
        this.openWorkbench();
    },

    openNewContactDialog(this: any, patch?: Partial<QuickFillPatch>): void {
        if (!this.settings) {
            this.openWorkbench();
            return;
        }
        this.openPersonCreatePrefilled({
            tagsAppend: [],
            ...patch,
        });
    },

    openPreMeetingDialog(this: any): void {
        if (!this.settings) {
            this.openWorkbench();
            return;
        }
        this.openOwnedDialog({
            title: runtimeText("ui.preMeetingTitle", "🛡️ 会前速查与偏好雷区大盘"),
            width: "800px",
            component: LazyContactsLowFreq,
            props: {
                name: "pre-meeting-hub",
                loadingTitle: "正在加载会前速查…",
                props: {
                    facade: this,
                    i18n: this.i18n,
                    onOpenPerson: (docId: string) => {
                        if (!this.isMobile) this.openWorkbench("people");
                        this.openPersonDoc(docId);
                        emitDataChanged({ topics: ["people"], docIds: [docId] }, this.lifecycleToken);
                    },
                },
            },
        });
    },

    openCoolingRadarDialog(this: any): void {
        if (!this.settings) {
            this.openWorkbench();
            return;
        }
        this.openOwnedDialog({
            title: runtimeText("ui.coolingRadarTitle", "🧊 关系降温预警与破冰重联中枢"),
            width: "800px",
            component: LazyContactsLowFreq,
            props: {
                name: "cooling-radar",
                loadingTitle: "正在加载降温预警…",
                props: {
                    facade: this,
                    i18n: this.i18n,
                    onOpenPerson: (docId: string) => {
                        if (!this.isMobile) this.openWorkbench("people");
                        this.openPersonDoc(docId);
                        emitDataChanged({ topics: ["people"], docIds: [docId] }, this.lifecycleToken);
                    },
                },
            },
        });
    },

    async refreshFollowupDueCount(this: any): Promise<number> {
        if (!this.settings) return 0;
        try {
            const data = await this.loadDashboard({ birthdayWindowDays: 7 });
            const dueFollowUps = (data.followUps ?? []).filter(
                (f: any) => f.item.status === "open" && (f.bucket === "today" || f.bucket === "overdue"),
            );
            const overdueCadences = (data.actions ?? []).filter(
                (a: any) => a.bucket === "overdue" && a.reasons.some((r: any) => r.kind === "stale"),
            );
            const totalCount = dueFollowUps.length + overdueCadences.length;
            this.followupDueCount = totalCount;
            this.registerLaunchpad();
            return totalCount;
        } catch {
            return 0;
        }
    },

    onWorkspaceReadyRefreshed(this: any): void {
        if (!this.isLifecycleActive()) return;
        this.registerLaunchpad();
        // FUNC-14：workspace ready 后立即首跑一次跟进提醒（3s 内点亮罗盘徽章），不再等 1 小时整点心跳。
        void this.checkFollowups(true);
    },

    /** FUNC-14：数据变更（建跟进/记互动等）后防抖刷新跟进徽章，避免列表与罗盘角标滞后。 */
    scheduleFollowupBadgeRefresh(this: any, delayMs = 600): void {
        if (typeof window === "undefined") return;
        if (!this.isLifecycleActive()) return;
        window.clearTimeout(this.followupBadgeTimer);
        this.followupBadgeTimer = window.setTimeout(() => {
            this.followupBadgeTimer = 0;
            if (!this.isLifecycleActive() || !this.settings || this.workspaceState?.kind !== "ready") return;
            void this.refreshFollowupDueCount();
        }, delayMs);
    },

    closeWorkbenchDialog(this: any): void {
        const request = this.workbenchHostCloseChannel?.request;
        if (typeof request !== "function") {
            this.workbenchDialog?.destroy();
            return;
        }
        void this.requestCloseWorkbenchDialog().catch(() => {});
    },

    /** UI-13：等待工作台真正关闭（或守卫取消）后再继续，避免移动端「全屏工作台 + 底层文档」双画布叠加。 */
    requestCloseWorkbenchDialog(this: any): Promise<boolean> {
        const dialog = this.workbenchDialog;
        if (!dialog) return Promise.resolve(true);
        const close = () => {
            try { dialog.destroy(); } catch { /* ignore */ }
        };
        const request = this.workbenchHostCloseChannel?.request;
        if (typeof request !== "function") {
            close();
            return Promise.resolve(true);
        }
        return new Promise((resolve) => {
            let settled = false;
            const waiters: Array<(closed: boolean) => void> | null = this.workbenchDialogWaiters ?? null;
            const finish = (closed: boolean) => {
                if (settled) return;
                settled = true;
                resolve(closed);
            };
            if (waiters) waiters.push((closed) => finish(closed));
            try {
                const outcome = (request as (cb: () => void) => unknown)(close);
                if (outcome && typeof (outcome as PromiseLike<unknown>).then === "function") {
                    void Promise.resolve(outcome).then((ok) => {
                        finish(Boolean(ok));
                    }).catch(() => finish(false));
                } else {
                    finish(!this.workbenchDialog);
                }
            } catch {
                finish(false);
            }
        });
    },

    handleQuickAction(this: any, action: string): void {
        switch (action) {
            case "速查联系人":
                this.openWorkbench("people");
                break;
            case "今日待联络":
                this.openCoolingRadarDialog();
                break;
            case "新增联系人":
                this.openNewContactDialog();
                break;
            case "会前速览":
                this.openPreMeetingDialog();
                break;
            case "快速记录一次人际互动":
            case "openQuickRecordDialog":
                this.openLaunchpadQuickRecord();
                break;
            case "会前30秒关系档案速览卡":
                this.openPreMeetingDialog();
                break;
            case "新建联系人与圈层标签":
                this.openNewContactDialog();
                break;
            case "查看近期需要联络预警名单":
                this.openCoolingRadarDialog();
                break;
            default:
                this.openWorkbench();
                break;
        }
    },

    registerLaunchpad(this: any): void {
        this.launchpadCleaner?.();
        const dueCount = this.getFollowupDueCount();
        this.launchpadCleaner = lvLaunchpad.register({
            id: "siyuan-contacts",
            name: runtimeText("appNameShort", "人脉"),
            fullName: runtimeText("appName", "小驴人脉"),
            svgIcon: "iconLvContacts",
            topBarElement: this.topBarElement,
            color: "#f97316",
            desc: runtimeText("ui.launchpadDesc", "关系图谱 · 联络提醒"),
            digit: 7,
            badge: dueCount > 0 ? runtimeText("ui.launchpadDueBadge", "{count} 位需联络", { count: dueCount }) : runtimeText("ui.launchpadReady", "已就绪"),
            badgeType: dueCount > 0 ? "warn" : "success",
            badgeProvider: () => {
                const n = this.getFollowupDueCount();
                return n > 0 ? runtimeText("ui.launchpadDueBadge", "{count} 位需联络", { count: n }) : runtimeText("ui.launchpadReady", "已就绪");
            },
            actions: ["速查联系人", "今日待联络", "新增联系人", "会前速览", "快速记录一次人际互动", "openQuickRecordDialog"],
            onAction: (act: string) => this.handleQuickAction(act),
            onClick: () => {
                this.openWorkbench();
            },
        });
    },

    async searchOmniContacts(this: any, keyword: string): Promise<LvSearchResultItem[]> {
        if (!keyword.trim() || !this.settings) return [];
        const kw = keyword.trim().toLowerCase();
        const results: LvSearchResultItem[] = [];
        const mobileFrontend = this.isMobile;
        const openResultDoc = (docId: string) => {
            if (!this.settings) {
                this.openWorkbench();
                return;
            }
            if (!mobileFrontend) this.openWorkbench("people");
            this.openPersonDoc(docId);
        };
        const scored: Array<{ score: number; item: LvSearchResultItem }> = [];
        try {
            const roster = await this.listContacts();
            const matchedPeople = roster.filter((p: any) => matchesContactQuery(p, keyword));
            for (const person of matchedPeople) {
                const kinshipHits = findMatchedKinshipMembers(person, keyword);
                const kinshipNote = kinshipHits.length > 0
                    ? runtimeText("ui.omniKinshipHit", "亲属关联命中：{names}", {
                        names: kinshipHits.map((k) => (k.relationLabel
                            ? runtimeText("ui.omniKinshipMember", "{name}（{relation}）", { name: k.name, relation: k.relationLabel })
                            : k.name)).join(runtimeText("ui.listSeparator", "、")),
                    })
                    : "";
                const snippet = [kinshipNote, person.group, person.phone, person.wechat, ...person.tags].filter(Boolean).join(" · ");
                scored.push({
                    score: scoreOmniResult(keyword, person.name, snippet, 0),
                    item: {
                        id: `contact_${person.docId}`,
                        source: runtimeText("appNameShort", "人脉"),
                        category: runtimeText("ui.omniCategoryContact", "联系人"),
                        title: person.name,
                        snippet,
                        badge: kinshipNote && !person.group ? runtimeText("ui.omniBadgeKinship", "亲属关联") : (person.group || runtimeText("ui.omniCategoryContact", "联系人")),
                        linkBlockId: person.docId,
                        onClick: () => {
                            openResultDoc(person.docId);
                            emitDataChanged({ topics: ["people"], docIds: [person.docId] }, this.lifecycleToken);
                        },
                    },
                });
            }
            const interactionStore = await loadInteractionStore(this);
            const tombstones = new Set(interactionStore.tombstones);
            const matchedEvents = interactionStore.events
                .filter((e: any) => !tombstones.has(e.id) && e.note && e.note.toLowerCase().includes(kw));
            for (const event of matchedEvents) {
                const person = roster.find((p: any) => p.docId === event.personDocId);
                const personName = person?.name || runtimeText("ui.contactFallback", "联系人");
                const typeLabel = interactionTypeLabel(event.type, event.direction);
                const title = `${personName} · ${event.localDate}`;
                scored.push({
                    score: scoreOmniResult(keyword, title, event.note, 2),
                    item: {
                        id: `interaction_${event.id}`,
                        source: runtimeText("appNameShort", "人脉"),
                        category: runtimeText("ui.omniCategoryInteraction", "互动记录"),
                        title,
                        snippet: event.note,
                        badge: typeLabel,
                        linkBlockId: event.personDocId,
                        onClick: () => {
                            openResultDoc(event.personDocId);
                            emitDataChanged({ topics: ["people"], docIds: [event.personDocId] }, this.lifecycleToken);
                        },
                    },
                });
            }
            const orgs = await this.listOrganizations().catch(() => []);
            const matchedOrgs = orgs.filter((org: any) =>
                org.name.toLowerCase().includes(kw) ||
                (org.profile?.shortName && org.profile.shortName.toLowerCase().includes(kw)) ||
                (org.profile?.description && org.profile.description.toLowerCase().includes(kw)),
            );
            for (const org of matchedOrgs) {
                const memberCount = org.memberships?.length ?? 0;
                const snippet = `${org.profile?.shortName ? runtimeText("ui.omniOrgShort", "简称: {short} · ", { short: org.profile.shortName }) : ""}${memberCount > 0 ? runtimeText("ui.omniOrgMembers", "{count} 位成员", { count: memberCount }) : runtimeText("ui.omniOrgNoMembers", "暂无成员")}${org.profile?.description ? runtimeText("ui.omniOrgIntro", " · 简介: {desc}", { desc: org.profile.description }) : ""}`;
                scored.push({
                    score: scoreOmniResult(keyword, org.name, [org.profile?.shortName, snippet].filter(Boolean).join(" "), 1),
                    item: {
                        id: `org_${org.docId}`,
                        source: runtimeText("appNameShort", "人脉"),
                        category: runtimeText("ui.omniCategoryOrg", "组织机构"),
                        title: org.name,
                        snippet,
                        badge: org.archived ? runtimeText("ui.omniOrgArchived", "已归档") : runtimeText("ui.omniOrgBadge", "组织"),
                        linkBlockId: org.docId,
                        onClick: () => {
                            if (!this.settings) {
                                this.openWorkbench();
                                return;
                            }
                            if (!mobileFrontend) this.openWorkbench("orgs");
                            this.openPersonDoc(org.docId);
                        },
                    },
                });
            }
            scored.sort((a, b) => b.score - a.score);
            for (const entry of scored.slice(0, 35)) results.push(entry.item);
        } catch (err) {
            console.warn("[LvContacts] 穿透搜索失败", err);
        }
        return results;
    },

    openHostDoc(this: any) {
        if (!this.isLifecycleActive() || !this.settings) return;
        return this.openDoc(this.settings.hostDocId);
    },

    openDoc(this: any, docId: string, options?: OpenDocOptions) {
        if (!this.isLifecycleActive() || !docId) return;
        if (!this.settings) {
            // 未初始化工作区（含恢复态）只走工作台向导，不直接切到宿主文档。
            this.openWorkbench();
            return;
        }
        const openDocument = () => {
            if (!this.isLifecycleActive()) return;
            const opening = openSiYuanDocument(this.app, docId, options);
            void opening.catch((error: unknown) => {
                if (!this.isLifecycleActive()) return;
                notify((tx("toast.openDocFailed", "打开文档失败，请重试：${err}")).replace("${err}", requestErrorMessage(error)), 6000, "error");
            });
            return opening;
        };
        if (this.isMobile && this.workbenchDialog) {
            // 先等全屏工作台真正关闭（守卫取消则中止跳转），再切宿主文档，保持单画布。
            return this.requestCloseWorkbenchDialog().then((closed: boolean) => {
                if (!closed || !this.isLifecycleActive()) return;
                return openDocument();
            });
        }
        return openDocument();
    },

    openPersonDoc(this: any, docId: string, options?: OpenDocOptions) {
        return this.openDoc(docId, options);
    },

    async openDocMenu(this: any, docId: string, event: MouseEvent): Promise<boolean> {
        if (!this.isLifecycleActive() || !docId) return false;
        return openDocumentContextMenu(docId, event, this.settings?.notebookId);
    },

    openSetting(this: any): void {
        this.openSettings();
    },

    openSettings(this: any) {
        if (!this.settings) {
            notify(tx("toast.workspaceNotReady", "请先完成人脉工作空间初始化"), 3000);
            return;
        }
        this.openOwnedDialog({
            title: runtimeText("ui.settingsDialogTitle", "小驴人脉 · 设置与健康度"),
            component: LazyContactsLowFreq,
            props: {
                name: "settings",
                loadingTitle: runtimeText("ui.settingsLoadingTitle", "正在加载设置页…"),
                props: { facade: this, settings: this.settings, i18n: this.i18n },
            },
            width: "min(880px, 94vw)",
        });
    },

    /** D6：从设置页/罗盘等处深链打开「同步与提醒」一屏卡（低频分包组件）。 */
    openSyncReminders(this: any): void {
        if (!this.isLifecycleActive()) return;
        if (!this.settings) {
            notify(tx("toast.workspaceNotReady", "请先完成人脉工作空间初始化"), 3000);
            return;
        }
        let closeOwned = () => {};
        const dispose = this.openOwnedDialog({
            title: this.i18n?.syncRemindersTitle ?? "同步与提醒",
            width: "min(680px, 94vw)",
            layerClassName: "lvct-sync-reminders-layer",
            component: LazyContactsLowFreq,
            props: {
                name: "sync-reminders",
                loadingTitle: runtimeText("ui.syncRemindersLoadingTitle", "正在加载同步与提醒…"),
                props: {
                    facade: this,
                    i18n: this.i18n,
                    onClose: () => closeOwned(),
                },
            },
        });
        closeOwned = dispose;
    },

    openWorkbenchDelegated(this: any, view?: WorkbenchView) {
        if (!this.isLifecycleActive()) return;
        window.clearTimeout(this.viewRequestTimer);
        this.viewRequestTimer = 0;
        if (this.isMobile) {
            this.openWorkbenchDialog(view);
        } else {
            this.requestedWorkbenchView = view;
            openTab({
                app: this.app,
                custom: {
                    icon: "iconLvContacts",
                    title: this.i18n?.tabTitle ?? "小驴人脉",
                    id: `${this.name}${TAB_TYPE}`,
                },
            });
            if (view) {
                const epoch = this.preferencesEpoch;
                const lifecycleToken = this.lifecycleToken;
                const tabToken = [...this.tabMounts.values()].at(-1);
                this.viewRequestTimer = window.setTimeout(() => {
                    if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive || epoch !== this.preferencesEpoch
                        || !tabToken?.isAlive()) return;
                    this.viewRequestTimer = 0;
                    window.dispatchEvent(new CustomEvent("lvct-workbench-view", { detail: { view, facade: this, token: tabToken } }));
                    if (this.requestedWorkbenchView === view) this.requestedWorkbenchView = undefined;
                }, 0);
            }
        }
    },

    openWorkbenchDialog(this: any, initialView?: WorkbenchView): void {
        if (!this.isLifecycleActive()) return;
        if (this.workbenchDialog) {
            if (initialView) {
                window.clearTimeout(this.viewRequestTimer);
                const epoch = this.preferencesEpoch;
                const lifecycleToken = this.lifecycleToken;
                const dialogToken = this.workbenchDialogToken;
                this.viewRequestTimer = window.setTimeout(() => {
                    if (!this.isLifecycleActive(lifecycleToken) || !this.preferencesActive || epoch !== this.preferencesEpoch
                        || !dialogToken?.isAlive() || this.workbenchDialogToken !== dialogToken) return;
                    this.viewRequestTimer = 0;
                    window.dispatchEvent(new CustomEvent("lvct-workbench-view", { detail: { view: initialView, facade: this, token: dialogToken } }));
                }, 0);
            }
            return;
        }
        const dialogToken = createLifecycleToken(this.lifecycleToken);
        this.workbenchDialogToken = dialogToken;
        const hostCloseChannel: { request?: (close: () => void) => void } = {};
        this.workbenchHostCloseChannel = hostCloseChannel;
        const closeWaiters: Array<(closed: boolean) => void> = [];
        this.workbenchDialogWaiters = closeWaiters;
        let unbindMobileViewport: (() => void) | null = null;
        this.workbenchDialog = new Dialog({
            title: this.i18n?.tabTitle ?? "小驴人脉",
            content: '<div class="lvct-dialog-root" style="height:100%;"></div>',
            width: "100vw",
            height: "100%",
            destroyCallback: () => {
                unbindMobileViewport?.();
                unbindMobileViewport = null;
                if (typeof document !== "undefined") document.documentElement.classList.remove("lvct-mobile-workbench-open");
                if (this.workbenchHostCloseChannel === hostCloseChannel) this.workbenchHostCloseChannel = null;
                if (this.workbenchDialogWaiters === closeWaiters) this.workbenchDialogWaiters = null;
                for (const resolveClose of closeWaiters.splice(0)) resolveClose(true);
                if (typeof document !== "undefined" && !document.querySelector(".b3-dialog.lvct-dialog-host, .lvct-mobile-dialog, .lvct-dialog-mask, .lvct-sheet")) {
                    document.getElementById("lvLaunchpadMobileEntry")?.classList.remove("lv-entry-suppressed");
                }
                (lvLaunchpad as { recomputeBallSuppression?: () => void }).recomputeBallSuppression?.();
                if (this.workbenchDialogToken !== dialogToken) return;
                dialogToken.invalidate();
                window.clearTimeout(this.viewRequestTimer);
                this.viewRequestTimer = 0;
                if (this.dialogInstance) {
                    unmount(this.dialogInstance);
                    this.dialogInstance = null;
                }
                this.workbenchDialog = null;
                this.workbenchDialogToken = null;
            },
        });
        this.workbenchDialog.element.classList.add("lvct-dialog-host");
        if (typeof document !== "undefined") document.documentElement.classList.add("lvct-mobile-workbench-open");
        const dialogContainer = this.workbenchDialog.element.querySelector(".b3-dialog__container") as HTMLElement | null;
        dialogContainer?.classList.add("lvct-dialog");
        if (typeof document !== "undefined") {
            document.getElementById("lvLaunchpadMobileEntry")?.classList.add("lv-entry-suppressed");
        }
        (lvLaunchpad as { recomputeBallSuppression?: () => void }).recomputeBallSuppression?.();
        if (typeof window !== "undefined") {
            const vv = window.visualViewport;
            const mql = window.matchMedia?.("(max-width: 680px)");
            const screenH = window.screen?.availHeight || 0;
            let baselineHeight = Math.max(window.innerHeight || 0, Math.round(vv?.height ?? 0));
            const isInputFocused = () => {
                const el = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
                if (!el) return false;
                const tag = el.tagName;
                return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
            };
            const syncMobileDialog = () => {
                const isMobileOrNarrow = Boolean(this.isMobile || lvLaunchpad.isMobileFrontend() || mql?.matches);
                dialogContainer?.classList.toggle("lvct-mobile-dialog", isMobileOrNarrow);
                const innerH = window.innerHeight || 0;
                const rawH = vv ? vv.height : innerH;
                const vvH = Math.max(180, Math.round(rawH || innerH));
                if (!isInputFocused() && vvH > baselineHeight) baselineHeight = vvH;
                this.workbenchDialog?.element.style.setProperty("--lvct-vv-h", `${vvH}px`);
                dialogContainer?.style.setProperty("--lvct-vv-h", `${vvH}px`);
                const availCollapsed = isMobileOrNarrow && isInputFocused() && screenH >= 520 && vvH <= 560 && (screenH - vvH > 160);
                const kbOpen = (Math.max(baselineHeight, innerH) - vvH > 110) || availCollapsed;
                dialogContainer?.classList.toggle("lvct-vv-keyboard-open", kbOpen);
            };
            syncMobileDialog();
            vv?.addEventListener("resize", syncMobileDialog);
            vv?.addEventListener("scroll", syncMobileDialog, { passive: true });
            window.addEventListener("resize", syncMobileDialog);
            mql?.addEventListener?.("change", syncMobileDialog);
            unbindMobileViewport = () => {
                vv?.removeEventListener("resize", syncMobileDialog);
                vv?.removeEventListener("scroll", syncMobileDialog);
                window.removeEventListener("resize", syncMobileDialog);
                mql?.removeEventListener?.("change", syncMobileDialog);
            };
        } else if (this.isMobile || lvLaunchpad.isMobileFrontend()) {
            dialogContainer?.classList.add("lvct-mobile-dialog");
        }
        const target = this.workbenchDialog.element.querySelector(".lvct-dialog-root") as HTMLElement | null;
        const header = this.workbenchDialog.element.querySelector(".b3-dialog__header") as HTMLElement | null;
        if (header && !header.querySelector(".lvct-mobile-dialog-close")) {
            const closeBtn = document.createElement("button");
            closeBtn.type = "button";
            closeBtn.className = "b3-dialog__close lvct-mobile-dialog-close";
            closeBtn.setAttribute("aria-label", runtimeText("ui.closeWorkbenchAria", "关闭工作台"));
            closeBtn.innerHTML = "✕";
            closeBtn.style.cssText = "display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;width:44px;height:44px;font-size:18px;border:none;background:transparent;color:var(--lvct-text-2,#5f6368);cursor:pointer;touch-action:manipulation;";
            closeBtn.onclick = () => this.closeWorkbenchDialog();
            header.appendChild(closeBtn);
        }
        /* 宿主关闭统一入口：桌面 ✕ / Esc / 遮罩 / 移动端注入的 ✕ 都先走 Workbench 的 canLeave，
           避免未保存的速记草稿被直接销毁。 */
        const requestHostClose = (event: Event) => {
            const dialog = this.workbenchDialog;
            if (!dialog || typeof hostCloseChannel.request !== "function") return;
            if (typeof document !== "undefined" && document.querySelector(".lvct-closeguard")) return;
            const target = event.target as HTMLElement | null;
            if (event.type === "keydown") {
                const kb = event as KeyboardEvent;
                if (isImeComposing(kb) || kb.key !== "Escape") return;
                if (!target || !dialog.element.contains(target)) return;
                const closeScope = dialogEscapeScope(target);
                if (closeScope) {
                    event.stopImmediatePropagation();
                    event.preventDefault();
                    closeScope();
                    return;
                }
            } else if (event.type === "click") {
                const onScrim = target === dialog.element || Boolean(target?.classList?.contains("b3-dialog__scrim"));
                const hostClose = Boolean(target?.closest?.(".b3-dialog__container > .b3-dialog__close"))
                    && target?.closest?.(".b3-dialog") === dialog.element;
                if (!onScrim && !hostClose) return;
            } else {
                return;
            }
            event.stopPropagation();
            event.preventDefault();
            void Promise.resolve(hostCloseChannel.request(() => dialog.destroy())).catch(() => {});
        };
        this.workbenchDialog.element.addEventListener("click", requestHostClose, true);
        this.workbenchDialog.element.addEventListener("keydown", requestHostClose, true);
        try {
            if (!target) throw new Error(tError("ui.dialogContainerMissing", "dialog 容器缺失"));
            void this.mountWorkbenchRoot(target, dialogToken, initialView,
                () => dialogToken.isAlive() && this.workbenchDialogToken === dialogToken,
                (instance: any) => { this.dialogInstance = instance; });
        } catch (error) {
            this.workbenchDialog?.destroy();
            throw error;
        }
    },

    async mountWorkbenchRoot(
        this: any,
        target: HTMLElement,
        token: LifecycleToken,
        initialView: WorkbenchView | undefined,
        isCurrent: () => boolean,
        onMounted: (instance: ReturnType<typeof mount>) => void,
    ): Promise<void> {
        const loadState = document.createElement("div");
        loadState.className = "lvct-workbench-load-state";
        loadState.setAttribute("role", "status");
        loadState.textContent = runtimeText("ui.workbenchLoading", "正在载入小驴人脉…");
        target.replaceChildren(loadState);
        try {
            if (!isCurrent()) return;
            target.replaceChildren();
            onMounted(mount(WorkbenchRoot, {
                target,
                props: { facade: this, initialView, hostCloseChannel: this.workbenchHostCloseChannel },
                context: new Map([[LIFECYCLE_CONTEXT, token]]),
            }));
        } catch (error) {
            if (!isCurrent()) return;
            loadState.textContent = runtimeText("ui.workbenchLoadFailed", "工作台载入失败：{err}", { err: requestErrorMessage(error) });
            loadState.setAttribute("role", "alert");
            const retry = document.createElement("button");
            retry.type = "button";
            retry.className = "b3-button b3-button--outline";
            retry.textContent = runtimeText("ui.retryLoad", "重试载入");
            retry.onclick = () => {
                retry.disabled = true;
                void this.mountWorkbenchRoot(target, token, initialView, isCurrent, onMounted);
            };
            loadState.append(document.createTextNode(" "), retry);
        }
    },

    onMenuContent(this: any, event: { detail: { protyle?: { element?: HTMLElement; block?: { rootID?: string } }; menu: { addItem: (item: unknown) => void } } }): void {
        const lifecycleToken = this.lifecycleToken;
        if (!this.isLifecycleActive(lifecycleToken) || !event?.detail?.menu) return;
        const rootId = event.detail.protyle?.block?.rootID;
        if (!rootId) return;
        const labels = contactMenuLabels(this.i18n);
        event.detail.menu.addItem({
            id: "lvct-capture",
            iconHTML: "",
            label: labels.captureFromNote,
            click: () => {
                if (this.isLifecycleActive(lifecycleToken)) this.openCaptureDialog(rootId);
            },
        });
        const protyleElement = event.detail.protyle?.element;
        const selectionText = protyleElement ? readSelectionWithin(protyleElement) : "";
        if (selectionText.trim()) {
            event.detail.menu.addItem({
                id: "lvct-selection-to-interaction",
                iconHTML: "",
                label: labels.recordInteraction,
                click: () => {
                    if (this.isLifecycleActive(lifecycleToken)) {
                        void this.openSelectionToInteraction({
                            rawText: selectionText.trim(),
                            rootId,
                            protyleElement,
                        });
                    }
                },
            });
            event.detail.menu.addItem({
                id: "lvct-recognize-selection",
                iconHTML: "",
                label: labels.recognizeSelection([...selectionText.trim()].length),
                click: () => {
                    if (this.isLifecycleActive(lifecycleToken)) void this.openRecognizeDialog(selectionText, rootId);
                },
            });
        }
        event.detail.menu.addItem({
            id: "lvct-recognize-doc",
            iconHTML: "",
            label: labels.recognizeDocument,
            click: () => {
                if (this.isLifecycleActive(lifecycleToken)) void this.recognizeWholeDocument(rootId);
            },
        });
    },

    onProtyleEvent(this: any, event: { detail?: { protyle?: { element: HTMLElement; block?: { rootID?: string } } } }): void {
        if (!this.isLifecycleActive()) return;
        const protyle = event.detail?.protyle;
        const rootID = protyle?.block?.rootID;
        if (rootID && protyle?.element) bindDocMirrorTypingListeners(rootID, protyle.element);
        this.stripController.handleProtyleEvent(event);
    },

    onProtyleDestroyed(this: any, event: { detail?: { protyle?: { element: HTMLElement } } }): void {
        if (!this.isLifecycleActive()) return;
        unbindDocMirrorTypingListeners(event.detail?.protyle?.element);
        this.stripController.handleProtyleDestroy(event);
    },

    registerWorkbenchTab(this: any, lifecycleToken: any): void {
        const plugin = this;
        this.addTab({
            type: TAB_TYPE,
            init() {
                if (!plugin.isLifecycleActive(lifecycleToken)) return;
                const state = this as any;
                if (plugin.tabMounts.get(state.element)?.isAlive()) return;
                state.__lvctDispose?.();
                const tabToken = createLifecycleToken(lifecycleToken);
                const container = document.createElement("div");
                container.className = "lvct-tab-root fn__flex-1";
                this.element.appendChild(container);
                const initialView = plugin.requestedWorkbenchView;
                plugin.requestedWorkbenchView = undefined;
                let instance: ReturnType<typeof mount> | null = null;
                const dispose = () => {
                    tabToken.invalidate();
                    const mounted = instance;
                    instance = null;
                    if (mounted) void unmount(mounted);
                    container.remove();
                    if (plugin.tabMounts.get(state.element) === tabToken) plugin.tabMounts.delete(state.element);
                    plugin.tabDisposers.delete(dispose);
                    if (state.__lvctDispose === dispose) state.__lvctDispose = null;
                };
                state.__lvctDispose = dispose;
                plugin.tabMounts.set(state.element, tabToken);
                plugin.tabDisposers.add(dispose);
                void plugin.mountWorkbenchRoot(container, tabToken, initialView,
                    () => tabToken.isAlive() && plugin.tabMounts.get(state.element) === tabToken,
                    (mounted: any) => { instance = mounted; });
            },
            destroy() {
                if (!plugin.isLifecycleActive(lifecycleToken)) return;
                (this as any).__lvctDispose?.();
            },
        });
    },

    registerLayoutHooks(this: any, lifecycleToken: any): void {
        lifecycleToken.onDispose(lvTicker.onHour("siyuan-contacts", () => {
            if (this.isLifecycleActive(lifecycleToken) && this.workspaceState.kind === "ready") void this.checkFollowups();
        }));
        lifecycleToken.onDispose(lvTicker.onDateCross("siyuan-contacts", () => {
            if (this.isLifecycleActive(lifecycleToken) && this.workspaceState.kind === "ready") {
                void this.checkFollowups(true);
                void pruneExpiredTrashAndPersist(this).catch(() => {});
            }
        }));

        lifecycleToken.onDispose(lvLaunchpad.ensureUnifiedEntry(this));
        lvLaunchpad.registerHostApi({ openTab, openMobileFileById, app: this.app });

        lifecycleToken.onDispose(lvAutomation.registerRule({
            id: "contacts-followup-due",
            name: runtimeText("ui.automationRuleName", "人脉跟进到期提醒"),
            desc: runtimeText("ui.automationRuleDesc", "触发时扫描今日到期跟进与定期联络并推送提醒卡"),
            enabled: true,
            triggerSource: "*",
            triggerType: "followup-due",
            actionPlugin: "siyuan-contacts",
            actionName: "followup-reminder",
            execute: async () => {
                if (!this.isLifecycleActive(lifecycleToken) || this.workspaceState.kind !== "ready") return false;
                const result = await this.checkFollowUpReminders(true);
                return result.delivered || result.count === 0;
            },
        }));
    },

    cleanupUiResources(this: any): void {
        disposeActiveCloseGuards();
        const wbDialog = this.workbenchDialog;
        const dlgInst = this.dialogInstance;
        this.workbenchDialog = null;
        this.dialogInstance = null;
        this.workbenchDialogToken?.invalidate();
        this.workbenchDialogToken = null;
        if (dlgInst) unmount(dlgInst);
        wbDialog?.destroy();
        for (const dispose of [...this.ownedDialogDisposers]) dispose();
        for (const dispose of [...this.tabDisposers]) dispose();
    },
};
