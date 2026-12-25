/**
 * doc-section 运行时 seam：把 withDocLock / 通知卡从 doc-section 的静态依赖中拆出。
 *
 * - 默认惰性加载 lv-notice-kit（仅首次真正同步写入/提示时触发），因此无头环境
 *   import doc-section 并执行纯读路径时不会加载 402 KB 的共享通知运行时；
 * - 也可由宿主或测试通过 configureDocSectionRuntime 注入等价实现；
 * - 若通知运行时不可用，仍保留本地进程内文档队列锁作为安全回退。
 */

type DocSectionLock = <T>(docId: string, task: () => Promise<T> | T) => Promise<T>;
type DocSectionNotifier = (payload: Record<string, unknown>) => unknown;

interface DocSectionRuntimeOptions {
    withDocLock?: DocSectionLock | null;
    notifyCard?: DocSectionNotifier | null;
}

interface NoticeKitModule {
    withDocLock?: DocSectionLock;
    lvNotify?: { card?: (payload: Record<string, unknown>) => unknown };
}

let injectedLock: DocSectionLock | null = null;
let injectedNotify: DocSectionNotifier | null = null;
let noticeRuntimePromise: Promise<NoticeKitModule | null> | null = null;

const localDocLockQueues = new Map<string, Promise<unknown>>();

export function configureDocSectionRuntime(options: DocSectionRuntimeOptions = {}): void {
    if ("withDocLock" in options) injectedLock = options.withDocLock ?? null;
    if ("notifyCard" in options) injectedNotify = options.notifyCard ?? null;
}

function importNoticeRuntime(): Promise<NoticeKitModule> {
    return import("../libs/lv-notice-kit") as Promise<unknown> as Promise<NoticeKitModule>;
}

function loadNoticeRuntime(): Promise<NoticeKitModule | null> {
    if (!noticeRuntimePromise) {
        noticeRuntimePromise = importNoticeRuntime().then(
            (mod) => mod,
            (error) => {
                noticeRuntimePromise = null;
                console.warn("[LvContacts] 受控区块运行时 lv-notice-kit 按需加载失败，使用本地回退锁:", error);
                return null;
            },
        );
    }
    return noticeRuntimePromise;
}

function runLocalDocLock<T>(docId: string, task: () => Promise<T> | T): Promise<T> {
    const previous = localDocLockQueues.get(docId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => task());
    const queued = run.then(() => undefined, () => undefined);
    localDocLockQueues.set(docId, queued);
    void queued.then(() => {
        if (localDocLockQueues.get(docId) === queued) localDocLockQueues.delete(docId);
    });
    return run;
}

export async function withDocSectionLock<T>(docId: string, task: () => Promise<T> | T): Promise<T> {
    if (injectedLock) return injectedLock(docId, task);
    const runtime = await loadNoticeRuntime();
    if (typeof runtime?.withDocLock === "function") {
        return runtime.withDocLock(docId, task) as Promise<T>;
    }
    return runLocalDocLock(docId, task);
}

export async function notifyDocSectionCard(payload: Record<string, unknown>): Promise<void> {
    try {
        if (injectedNotify) {
            await injectedNotify(payload);
            return;
        }
        const runtime = await loadNoticeRuntime();
        const card = runtime?.lvNotify?.card;
        if (typeof card === "function") {
            card(payload);
            return;
        }
        console.warn(
            "[LvContacts] 受控区块通知运行时不可用，已跳过界面提示卡：",
            String((payload as { title?: unknown }).title ?? ""),
        );
    } catch (error) {
        console.warn("[LvContacts] 受控区块提示卡发送失败:", error);
    }
}
