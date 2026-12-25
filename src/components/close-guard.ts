/**
 * 关闭守卫（B06 重做）：拦截未保存修改，给出「保存并离开 / 放弃并离开 / 取消」
 * 三选一与改动明细，替代宿主原生 confirm（原生框说不清改了什么、也没有保存出口）。
 *
 * 作用域模型（含 Svelte 5 snippet 边界的现实）：
 * - createCloseScope()：LvctDialog / Workbench 各建一个作用域；父链经 getContext 连接，
 *   对话框作用域自动登记为工作台作用域的子作用域。
 * - useCloseGuard(item)：注册单个守卫项。注意：对话框的 children 片段在**定义处**的
 *   上下文里初始化（Svelte 5 语义），因此内容的守卫项通常落在工作台根作用域，而不是
 *   包着它的 LvctDialog 作用域——这不是 bug，是解析规则的一部分。
 * - 关闭解析顺序：自身作用域 → 沿父链向上 → 孤儿作用域（无上下文的独立挂载内容，
 *   如 svelteDialog 直挂的捕获弹窗）。第一个非空聚合生效。
 * - 语义与旧版一致：busy 时不关；脏时先过弹窗；「保存并离开」失败留在原地。
 * 文案经 configureCloseGuardI18n 接入双语（模块层拿不到组件的 i18n prop）。
 */
import { getContext, onDestroy, onMount, setContext } from "svelte";
import { decideClose, type CloseGuardState } from "../domain/close-policy";
import { translateText } from "../domain/translation";
import { getFocusableElements } from "../shared/focusable-elements";

const KEY = Symbol("lvct-close-guard");

export interface CloseGuardItem {
    /** 忙碌时不允许关闭（静默阻止，与旧版一致） */
    busy: () => boolean;
    dirty: () => boolean;
    /** 改动明细，每条一句话；缺省时显示通用文案 */
    changes?: () => string[];
    /** 提供「保存并离开」；未提供则弹窗只有 放弃/取消 */
    save?: () => Promise<void>;
}

export interface CloseGuardSummary {
    changes: string[];
    canSave: boolean;
    save: () => Promise<void>;
}

export interface CloseScope {
    hasBlocked: (panel?: HTMLElement | null) => boolean;
    dirtyChanges: (panel?: HTMLElement | null) => CloseGuardSummary | null;
    requestClose: () => Promise<boolean>;
    addItem: (item: CloseGuardItem) => void;
    removeItem: (item: CloseGuardItem) => void;
}

interface ScopeInternals {
    parent?: CloseScope & ScopeInternals;
    children: Set<CloseScope & ScopeInternals>;
    getPanel?: () => HTMLElement | undefined;
}

let guardI18n: Readonly<Record<string, string>> | undefined;

/** 插件入口注入宿主语言资源（index.ts onload 调用一次） */
export function configureCloseGuardI18n(i18n?: Readonly<Record<string, string>>): void {
    guardI18n = i18n;
}

function text(key: string, fallback: string, values?: Record<string, string | number>): string {
    return translateText(guardI18n, key, fallback, values);
}

function aggregate(items: Iterable<CloseGuardItem>): CloseGuardSummary | null {
    const changes: string[] = [];
    let canSave = true;
    const saves: Array<() => Promise<void>> = [];
    for (const item of items) {
        const state = readGuardState(item);
        if (state.busy || !state.dirty) continue;
        changes.push(...(item.changes?.() ?? [text("guardGenericChange", "有未保存的修改")]));
        if (item.save) saves.push(item.save);
        else canSave = false;
    }
    if (changes.length === 0) return null;
    return { changes, canSave, save: async () => { for (const save of saves) await save(); } };
}

function combineSummaries(summaries: Array<CloseGuardSummary | null>): CloseGuardSummary | null {
    const present = summaries.filter((summary): summary is CloseGuardSummary => summary !== null);
    if (present.length === 0) return null;
    return {
        changes: present.flatMap((summary) => summary.changes),
        canSave: present.every((summary) => summary.canSave),
        save: async () => { for (const summary of present) await summary.save(); },
    };
}

const REMOTE_GUARD_KEY = "__lvctCloseGuardRemoteItems";
/** 跨分包守卫桥：低频分包自带独立 Svelte 运行时拿不到主包 context，凭共享 window Set 把守卫项并入主包弹窗作用域。 */
function remoteGuardItems(): Set<CloseGuardItem> {
    const g = globalThis as typeof globalThis & { [REMOTE_GUARD_KEY]?: Set<CloseGuardItem> };
    return (g[REMOTE_GUARD_KEY] ??= new Set<CloseGuardItem>());
}

function createRegistryScope(getPanel?: () => HTMLElement | undefined): CloseScope & ScopeInternals {
    const items = new Set<CloseGuardItem>();
    const children = new Set<CloseScope & ScopeInternals>();
    // 仅带 panel 的弹窗作用域直接吸收远端项；工作台根作用域经子作用域汇总，避免同一项重复弹两次。
    const includeRemote = typeof getPanel === "function";
    const sameOrUnscopedPanel = (child: CloseScope & ScopeInternals, panel?: HTMLElement | null): boolean => {
        if (!panel) return true;
        const childPanel = child.getPanel?.() ?? null;
        return !childPanel || childPanel === panel;
    };
    const scope: CloseScope & ScopeInternals = {
        children,
        getPanel,
        hasBlocked: (panel?: HTMLElement | null) =>
            [...items].some((item) => decideClose(readGuardState(item)) === "blocked")
            || (includeRemote && [...remoteGuardItems()].some((item) => decideClose(readGuardState(item)) === "blocked"))
            || [...children].some((child) => sameOrUnscopedPanel(child, panel) && child.hasBlocked(panel)),
        dirtyChanges: (panel?: HTMLElement | null) => combineSummaries([
            aggregate(items),
            ...(includeRemote ? [aggregate(remoteGuardItems())] : []),
            ...[...children]
                .filter((child) => sameOrUnscopedPanel(child, panel))
                .map((child) => child.dirtyChanges(panel)),
        ]),
        /* CODE-02.1：busy 独立于脏草稿阻断——不脏也可能在写入/AI/迁移/扫描/导出中 */
        requestClose: async () => {
            const panel = getPanel?.() ?? null;
            if (scope.hasBlocked(panel)) {
                showCloseGuardBusyHint();
                return false;
            }
            return requestScopeClose(scope.dirtyChanges(panel));
        },
        addItem: (item) => { items.add(item); allGuardItems.add(item); },
        removeItem: (item) => { items.delete(item); allGuardItems.delete(item); },
    };
    return scope;
}

function readGuardState(item: CloseGuardItem): CloseGuardState {
    try {
        if (item.busy()) return { busy: true, dirty: false };
        return { busy: false, dirty: item.dirty() };
    } catch {
        return { busy: true, dirty: false };
    }
}

/** FUNC-01.7：跨作用域的脏草稿全量查询（工作台数据变化提示用）。
 *  项在守卫组件卸载时经 removeItem 移除，注册表不留悬挂项。 */
const allGuardItems = new Set<CloseGuardItem>();

export function anyDirtyChanges(): CloseGuardSummary | null {
    return combineSummaries([aggregate(allGuardItems), aggregate(remoteGuardItems())]);
}

/** 无上下文的独立挂载内容（svelteDialog 直挂的弹窗等）兜底作用域 */
const orphanScope: CloseScope & ScopeInternals = createRegistryScope();

export function createCloseScope(getPanel?: () => HTMLElement | undefined): CloseScope {
    const parent = getContext<CloseScope & ScopeInternals | undefined>(KEY) ?? orphanScope;
    const scope = createRegistryScope(getPanel);
    const withParent = scope as CloseScope & ScopeInternals;
    withParent.parent = parent;
    parent.children.add(withParent);
    onDestroy(() => parent.children.delete(withParent));
    // 对话框的 X 按钮走「busy 阻断 → 自身 → 父链 → 孤儿」解析；禁止跨不同 .lvct-dialog-panel 上溯父作用域
    scope.requestClose = async () => {
        if (resolveBusy(withParent)) {
            showCloseGuardBusyHint(); /* CODE-02.1：忙碌即不关，给轻量可见提示而非静默无响应 */
            return false;
        }
        return requestScopeClose(resolveSummary(withParent));
    };
    setContext(KEY, withParent);
    return scope;
}

/** 关闭解析：自身 → 沿同弹窗父链到根 → 孤儿作用域（不跨不同 .lvct-dialog-panel 上溯），第一个非空聚合生效 */
function resolveSummary(scope: CloseScope): CloseGuardSummary | null {
    const originPanel = (scope as CloseScope & ScopeInternals).getPanel?.() ?? null;
    let current: (CloseScope & ScopeInternals) | undefined = scope as CloseScope & ScopeInternals;
    const visited = new Set<CloseScope>();
    while (current && !visited.has(current)) {
        visited.add(current);
        const currentPanel = current.getPanel?.() ?? null;
        if (originPanel && currentPanel && currentPanel !== originPanel) {
            return null;
        }
        const summary = current.dirtyChanges(originPanel);
        if (summary) return summary;
        current = current.parent;
    }
    return originPanel ? null : orphanScope.dirtyChanges();
}

/** CODE-02.1：作用域链上是否存在忙碌项——busy 不再依赖「恰好也脏」才阻断 */
function resolveBusy(scope: CloseScope): boolean {
    const originPanel = (scope as CloseScope & ScopeInternals).getPanel?.() ?? null;
    let current: (CloseScope & ScopeInternals) | undefined = scope as CloseScope & ScopeInternals;
    const visited = new Set<CloseScope>();
    while (current && !visited.has(current)) {
        visited.add(current);
        const currentPanel = current.getPanel?.() ?? null;
        if (originPanel && currentPanel && currentPanel !== originPanel) {
            return false;
        }
        if (current.hasBlocked(originPanel)) return true;
        current = current.parent;
    }
    return originPanel ? false : orphanScope.hasBlocked();
}

/** 作用域关闭：有脏项先弹三选一；「保存并离开」执行聚合保存，失败留在原地 */
async function requestScopeClose(summary: CloseGuardSummary | null): Promise<boolean> {
    if (!summary || summary.changes.length === 0) return true;
    const choice = await openGuardDialog(summary);
    if (choice === "discard") return true;
    if (choice === "save") {
        try {
            await summary.save();
            return true;
        } catch (error) {
            return false;
        }
    }
    return false;
}

export async function checkCloseGuardItem(item: CloseGuardItem): Promise<boolean> {
    const decision = decideClose(readGuardState(item));
    if (decision === "blocked") {
        showCloseGuardBusyHint();
        return false;
    }
    if (decision === "allow") return true;
    const choice = await openGuardDialog({
        changes: item.changes?.() ?? [text("guardGenericChange", "有未保存的修改")],
        canSave: Boolean(item.save),
    });
    if (choice === "discard") return true;
    if (choice === "save") {
        try {
            await item.save?.();
            return true;
        } catch {
            return false;
        }
    }
    return false;
}

export function useCloseGuard(item: CloseGuardItem): (close: () => void) => Promise<void> {
    const scope = getContext<CloseScope | undefined>(KEY);
    if (!scope) {
        /* 跨分包挂载（或独立孤儿弹窗）：登记到共享远端集合，由主包弹窗/工作台作用域汇总守卫。 */
        onMount(() => {
            remoteGuardItems().add(item);
            return () => { remoteGuardItems().delete(item); };
        });
        return async (close: () => void) => {
            if (await checkCloseGuardItem(item)) close();
        };
    }
    onMount(() => {
        scope.addItem(item);
        return () => { scope.removeItem(item); };
    });
    return async (close: () => void) => {
        if (await checkCloseGuardItem(item)) close();
    };
}

export type CloseGuardChoice = "save" | "discard" | "cancel";

let closeGuardBusyHintTimer: ReturnType<typeof setTimeout> | null = null;
/** busy 阻断关闭时给轻量可见提示，避免用户点关闭/遮罩后毫无反馈（不阻塞交互、不写业务数据）。 */
function showCloseGuardBusyHint(): void {
    if (typeof document === "undefined" || !document.body) return;
    let hint = document.getElementById("lvct-closeguard-busy-hint");
    if (!hint) {
        hint = document.createElement("div");
        hint.id = "lvct-closeguard-busy-hint";
        hint.className = "lvct-closeguard-busy-hint";
        hint.setAttribute("role", "status");
        hint.setAttribute("aria-live", "polite");
        hint.style.cssText = "position:fixed;left:50%;bottom:max(24px,calc(12px + env(safe-area-inset-bottom,0px)));transform:translateX(-50%);z-index:1361;max-width:min(92vw,360px);padding:8px 14px;border-radius:999px;background:var(--b3-theme-surface,#ffffff);color:var(--b3-theme-on-surface,#0f172a);border:1px solid var(--b3-border-color,rgba(15,23,42,0.16));box-shadow:0 8px 24px rgba(15,23,42,0.18);font-size:13px;line-height:1.4;text-align:center;pointer-events:none;";
        document.body.appendChild(hint);
    }
    hint.textContent = text("guardBusyHint", "正在处理中，请稍候再关闭…");
    if (closeGuardBusyHintTimer) clearTimeout(closeGuardBusyHintTimer);
    closeGuardBusyHintTimer = setTimeout(() => {
        closeGuardBusyHintTimer = null;
        try { document.getElementById("lvct-closeguard-busy-hint")?.remove(); } catch { /* ignore */ }
    }, 2200);
}

const activeCloseGuardCleanups = new Set<() => void>();

/** 插件卸载或清理 UI 资源时，强制收起残留关闭守卫浮层并恢复背景 DOM 的 inert/aria-hidden 状态 */
export function disposeActiveCloseGuards(): void {
    for (const cleanup of [...activeCloseGuardCleanups]) {
        try { cleanup(); } catch {}
    }
    activeCloseGuardCleanups.clear();
    if (typeof document === "undefined") return;
    const leftovers = document.querySelectorAll(".lvct-closeguard");
    if (leftovers.length > 0) {
        for (const el of leftovers) el.remove();
        for (const child of document.body.children) {
            if (child instanceof HTMLElement) {
                child.removeAttribute("inert");
                if (child.getAttribute("aria-hidden") === "true") {
                    child.removeAttribute("aria-hidden");
                }
            }
        }
    }
}

/** 三选一弹窗（DOM 直挂 body，带 lvct-dialog-root 令牌根）。Esc/遮罩 = 取消。只出选择，不执行保存。 */
function openGuardDialog(summary: { changes: string[]; canSave: boolean }): Promise<CloseGuardChoice> {
    return new Promise((resolve) => {
        const previousActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        let finished = false;
        let cleanupRef: (() => void) | null = null;
        const onKeydown = (event: KeyboardEvent) => {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                finish("cancel");
                return;
            }
            if (event.key !== "Tab") return;
            const focusable = getFocusableElements(overlay);
            if (focusable.length === 0) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (!overlay.contains(document.activeElement)) {
                event.preventDefault();
                first.focus();
            } else if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };
        interface SiblingState {
            element: HTMLElement;
            hadAriaHidden: boolean;
            oldAriaHidden: string | null;
            hadInert: boolean;
        }
        const isolatedSiblings: SiblingState[] = [];
        const finish = (choice: CloseGuardChoice) => {
            if (finished) return;
            finished = true;
            if (cleanupRef) activeCloseGuardCleanups.delete(cleanupRef);
            document.removeEventListener("keydown", onKeydown, true);
            for (const item of isolatedSiblings) {
                if (!item.element.isConnected) continue;
                if (item.hadAriaHidden && item.oldAriaHidden !== null) {
                    item.element.setAttribute("aria-hidden", item.oldAriaHidden);
                } else {
                    item.element.removeAttribute("aria-hidden");
                }
                if (!item.hadInert) {
                    item.element.removeAttribute("inert");
                }
            }
            overlay.remove();
            if (previousActive?.isConnected) queueMicrotask(() => previousActive.focus());
            resolve(choice);
        };
        cleanupRef = () => finish("cancel");
        activeCloseGuardCleanups.add(cleanupRef);

        const overlay = document.createElement("div");
        overlay.className = "lvct-dialog-root lvct-closeguard";
        const changesHtml = summary.changes
            .map((change) => `<li>${escapeHtml(change)}</li>`)
            .join("");
        overlay.innerHTML = `
            <div class="lvct-closeguard__mask"></div>
            <div class="lvct-closeguard__panel" role="alertdialog" aria-modal="true"
                aria-label="${escapeHtml(text("guardTitle", "有未保存的修改"))}">
                <h3>${escapeHtml(text("guardTitle", "有未保存的修改"))}</h3>
                <p class="lvct-closeguard__hint">${escapeHtml(text("guardHint", "以下修改尚未保存："))}</p>
                <ul class="lvct-closeguard__list">${changesHtml}</ul>
                <div class="lvct-closeguard__actions">
                    <button type="button" class="b3-button b3-button--cancel" data-choice="cancel">
                        ${escapeHtml(text("guardCancel", "取消"))}</button>
                    <button type="button" class="b3-button b3-button--outline" data-choice="discard">
                        ${escapeHtml(text("guardDiscard", "放弃并离开"))}</button>
                    <button type="button" class="b3-button b3-button--text" data-choice="save">
                        ${escapeHtml(text("guardSave", "保存并离开"))}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);

        /* D-18：背景元素焦点与辅助技术隔离，避免读屏读到遮罩下方背景内容 */
        for (const child of document.body.children) {
            if (child !== overlay && child instanceof HTMLElement) {
                isolatedSiblings.push({
                    element: child,
                    hadAriaHidden: child.hasAttribute("aria-hidden"),
                    oldAriaHidden: child.getAttribute("aria-hidden"),
                    hadInert: child.hasAttribute("inert"),
                });
                child.setAttribute("aria-hidden", "true");
                child.setAttribute("inert", "");
            }
        }
        const saveButton = overlay.querySelector<HTMLButtonElement>("button[data-choice='save']");
        if (!summary.canSave) saveButton?.remove();
        for (const button of overlay.querySelectorAll<HTMLButtonElement>("button[data-choice]")) {
            button.addEventListener("click", () => finish(button.dataset.choice as CloseGuardChoice));
        }
        overlay.querySelector(".lvct-closeguard__mask")!.addEventListener("click", () => finish("cancel"));
        document.addEventListener("keydown", onKeydown, true);
        /* 无保存出口时默认焦点必须落在取消，绝不聚焦破坏性的「放弃并离开」 */
        const defaultFocusChoice: CloseGuardChoice = summary.canSave ? "save" : "cancel";
        (overlay.querySelector(`button[data-choice='${defaultFocusChoice}']`) as HTMLElement | null)?.focus();
    });
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}
