/**
 * 人脉文档自动增量镜像调度器（DocumentMirrorScheduler）
 *
 * 核心机制：
 * 1. 防抖调度：对同一人物文档 ID 800ms 防抖，并发或短时间内多次数据变更合并为一次镜像写入；
 * 2. 单飞去重：同一文档同一时刻最多一个全量同步在跑，跑完若又有新变更只补跑一次；
 * 3. 避免光标干扰：当用户正在思源当前活跃编辑器中积极编辑该文档时，推迟 3 秒后重试，避免影响光标位置与撤销栈；
 * 4. 有界重试：失败最多补偿 2 次（1.5s / 3s 指数退避），绝不无限循环重试；
 * 5. 非阻塞容错：自动镜像失败时记录可读日志并限频提示，绝不抛出异常阻断用户在前台工作台的操作。
 */

import type { Plugin } from "siyuan";
import * as siyuan from "siyuan";
import type { ContactsSettings } from "../domain/model.ts";
import type { ContactSummary } from "../domain/person.ts";
import { getRoster } from "./roster.ts";
import { enrichContactProfiles } from "./people-profiles.ts";
import { documentExists, DuplicateMarkedBlockError } from "../api/blocks.ts";
import { syncFullPersonDocument } from "./doc-section.ts";

const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingAttempts = new Map<string, number>();
const lastTypingTimes = new Map<string, number>();
const inFlight = new Map<string, Promise<boolean>>();
const rerunRequested = new Set<string>();
const lastNotifiedAt = new Map<string, number>();

const MAX_MIRROR_ATTEMPTS = 2;
const RETRY_BASE_MS = 1_500;
const RETRY_CAP_MS = 10_000;
const NOTIFY_THROTTLE_MS = 60_000;

/** 记录某文档正在被用户键盘输入编辑（用于推迟后台投影，防光标跳动） */
export function markDocumentActiveTyping(docId: string): void {
    if (!docId) return;
    lastTypingTimes.set(docId, Date.now());
}

const typingBindings = new WeakMap<HTMLElement, { docId: string; handler: EventListener }>();

/** 挂接 Protyle 输入事件：真正的“正在打字”信号，避免把 markDocumentActiveTyping 做成死代码。 */
export function bindDocMirrorTypingListeners(docId: string, element: HTMLElement | null | undefined): void {
    if (!docId || !element) return;
    const existing = typingBindings.get(element);
    if (existing) {
        // Protyle 容器会复用：同一 element 切换文档时必须更新归属，不能锁死首个 docId。
        existing.docId = docId;
        return;
    }
    const binding: { docId: string; handler: EventListener } = {
        docId,
        handler: () => markDocumentActiveTyping(binding.docId),
    };
    for (const eventName of ["input", "compositionstart", "paste", "drop"]) {
        element.addEventListener(eventName, binding.handler, true);
    }
    typingBindings.set(element, binding);
}

/** 卸载 Protyle 输入监听（destroy-protyle 时调用）。 */
export function unbindDocMirrorTypingListeners(element: HTMLElement | null | undefined): void {
    if (!element) return;
    const binding = typingBindings.get(element);
    if (!binding) return;
    for (const eventName of ["input", "compositionstart", "paste", "drop"]) {
        element.removeEventListener(eventName, binding.handler, true);
    }
    typingBindings.delete(element);
}

function scheduleRetry(plugin: Plugin, personDocId: string, attempt: number): void {
    const delay = Math.min(RETRY_BASE_MS * 2 ** Math.max(0, attempt - 1), RETRY_CAP_MS);
    schedulePersonDocMirror(plugin, personDocId, delay, attempt);
}

function notifyMirrorFailure(personDocId: string, error: unknown, attempt: number): void {
    const now = Date.now();
    if (now - (lastNotifiedAt.get(personDocId) ?? 0) < NOTIFY_THROTTLE_MS) return;
    lastNotifiedAt.set(personDocId, now);
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[LvContacts] 后台自动同步人物文档失败（已重试 ${attempt} 次，停止自动重试）(${personDocId}): ${message}`, error);
}

/** 调度某人物文档的自动增量镜像（attempt 为已消耗的重试次数） */
export function schedulePersonDocMirror(
    plugin: Plugin,
    personDocId: string,
    delayMs = 800,
    attempt = 0,
): void {
    if (!personDocId) return;
    const existing = pendingTimers.get(personDocId);
    if (existing) clearTimeout(existing);
    pendingAttempts.set(personDocId, attempt);

    const timer = setTimeout(async () => {
        pendingTimers.delete(personDocId);
        const nextAttempt = pendingAttempts.get(personDocId) ?? attempt;
        pendingAttempts.delete(personDocId);
        await runPersonDocMirror(plugin, personDocId, nextAttempt);
    }, delayMs);

    pendingTimers.set(personDocId, timer);
}

function isActivelyEditing(personDocId: string): boolean {
    try {
        const activeEditor = (siyuan as { getActiveEditor?: () => unknown }).getActiveEditor?.() as { protyle?: { element?: HTMLElement; block?: { rootID?: string } } } | null;
        const activeRootId = activeEditor?.protyle?.block?.rootID;
        if (activeRootId !== personDocId) return false;
        const lastType = lastTypingTimes.get(personDocId) ?? 0;
        if (Date.now() - lastType < 3_000) return true;
        const element = activeEditor?.protyle?.element;
        if (element && typeof document !== "undefined" && document.activeElement) {
            return element.contains(document.activeElement);
        }
        return false;
    } catch {
        return false;
    }
}

/** 执行单文档后台同步镜像（单飞 + 有界补偿重试；绝不无限重试） */
export async function runPersonDocMirror(plugin: Plugin, personDocId: string, attempt = 0): Promise<boolean> {
    const running = inFlight.get(personDocId);
    if (running) {
        rerunRequested.add(personDocId);
        return false;
    }

    const task = (async (): Promise<boolean> => {
        try {
            const settings = (plugin as Plugin & { settings?: ContactsSettings }).settings;
            if (!settings) return false;

            // 检查活跃编辑器：若用户正停留在该文档中且近期有输入，延后 3 秒避开光标
            if (isActivelyEditing(personDocId)) {
                schedulePersonDocMirror(plugin, personDocId, 3_000, attempt);
                return false;
            }

            if (!(await documentExists(personDocId))) return false;

            const people = await getRoster(settings);
            const person = people.find((item) => item.docId === personDocId);
            if (!person) return false;

            // 后台镜像不得把前台刚写入的 profile 组织/称谓信息抹掉：缺 profile 时跳过该区块。
            let enriched: ContactSummary | undefined;
            try {
                [enriched] = await enrichContactProfiles([person], plugin);
            } catch (err) {
                console.warn("[LvContacts] 后台镜像读取人物 profile 未完成，跳过基本档案区块:", err);
            }
            await syncFullPersonDocument(plugin, enriched ?? person, { skipProfile: !enriched?.profile });
            return true;
        } catch (err) {
            if (err instanceof DuplicateMarkedBlockError) {
                // 重复标记是文档结构问题，重试只会重复失败；直接止损，等人工保留唯一规范块。
                console.warn(`[LvContacts] 后台自动同步检测到重复标记区块，已停止重试 (${personDocId}): ${err.message}`);
                return false;
            }
            if (attempt < MAX_MIRROR_ATTEMPTS) {
                console.warn(`[LvContacts] 后台自动同步人物文档未完成，安排第 ${attempt + 1} 次补偿重试 (${personDocId}):`, err);
                scheduleRetry(plugin, personDocId, attempt + 1);
            } else {
                notifyMirrorFailure(personDocId, err, attempt);
            }
            return false;
        }
    })();

    inFlight.set(personDocId, task);
    try {
        return await task;
    } finally {
        inFlight.delete(personDocId);
        if (rerunRequested.delete(personDocId)) {
            schedulePersonDocMirror(plugin, personDocId, 0);
        }
    }
}

/** 销毁所有挂起的调度定时器（插件卸载或页面关闭时调用） */
export function disposeDocMirrorScheduler(): void {
    for (const timer of pendingTimers.values()) {
        clearTimeout(timer);
    }
    pendingTimers.clear();
    pendingAttempts.clear();
    lastTypingTimes.clear();
    lastNotifiedAt.clear();
    rerunRequested.clear();
}
