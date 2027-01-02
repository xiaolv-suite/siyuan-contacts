/**
 * 确定性 IIFE 懒加载分包器（参考小驴闪卡 / 小驴考试已验证方案）：
 * - 通过 <script> 与 <link> 离线按需加载 dist/chunks/<name>.js(.css)，零 eval/CSP 依赖；
 * - 优先使用 resolveLvAssetBase("siyuan-contacts") 根绝对路径（适配 Electron /stage/build/app/ 与移动 WebView），
 *   并兼容相对路径回退（./plugins/siyuan-contacts/、./）；
 * - 加载失败、超时或注册表缺失时清理脏节点并抛出明确错误，绝不静默假装为空，支持用户点击重试重新请求。
 */
import { resolveLvAssetBase } from "./lv-asset-base.ts";
import { resolveContactsChunkVersion } from "../domain/chunk-version.ts";
import { assertContactsHostBridgeReady, assertContactsLibsReady } from "./contacts-shared-manifest.ts";

export type ContactsChunkName = "libs" | "relation-graph" | "offline-map" | "settings" | "data-io" | "hub" | "diary-footprint";

/**
 * 共享 window.__lvChunks 中的联系人专属键前缀：
 * - 闪卡/考试也使用同一 window.__lvChunks 注册表，且都有 libs（闪卡还有 hub）；
 * - 拾遗也有 settings；因此联系人分包不得复用裸键 libs/hub/settings，否则会误把别的插件的模块当成自己的。
 */
export const CONTACTS_CHUNK_REGISTRY_PREFIX = "siyuan-contacts:";
export function contactsChunkRegistryKey(name: ContactsChunkName): string {
    return `${CONTACTS_CHUNK_REGISTRY_PREFIX}${name}`;
}

/**
 * 共享 DOM 中的脚本/样式节点 id 专属前缀：
 * 闪卡/考试/人脉 loader 均曾使用裸 id lv-chunk-js-<name> / lv-chunk-css-<name>；
 * 同 id 不同 src/href 时后加载者会 existing.remove() 摘掉对方节点（如 hub.css 链接互删）。
 */
export const CONTACTS_CHUNK_DOM_ID_PREFIX = "siyuan-contacts-chunk";
export function contactsChunkDomId(kind: "js" | "css", name: ContactsChunkName): string {
    return `${CONTACTS_CHUNK_DOM_ID_PREFIX}-${kind}-${name}`;
}

const CHUNKS_WITH_CSS = new Set<ContactsChunkName>(["libs", "relation-graph", "settings", "data-io", "hub"]);
/** 三组低频组件共用同一份全局低频样式（由 settings 分包产出）；首开任一组都先注入共享 CSS。 */
const SHARED_CSS_CHUNK: Partial<Record<ContactsChunkName, ContactsChunkName>> = {
    "data-io": "settings",
    hub: "settings",
};

export interface ContactsChunkMount {
    mount(
        target: HTMLElement,
        props: Record<string, unknown>,
    ): {
        update?(nextProps: Record<string, unknown>): void;
        requestClose?(): Promise<boolean>;
        destroy(): void;
    };
    /** 低频服务（主包按需调用）：目前为迁移包导出/预览/合并。 */
    services?: unknown;
}

export interface ContactsLibsChunkModule {
    readonly shared: readonly string[];
}

export interface ContactsChunkModuleMap {
    /** 共享 domain/api/services/libs 纯 JS IIFE 分包（无 CSS，自动先于功能分包加载） */
    "libs": ContactsLibsChunkModule;
    "relation-graph": ContactsChunkMount;
    "offline-map": ContactsChunkMount;
    /** 设置/组织/字段类低频组件：mount(target, { name, props }) 按注册名挂载子组件 */
    "settings": ContactsChunkMount;
    /** 导入导出、通讯录、捕获与数据维护类低频组件 */
    "data-io": ContactsChunkMount;
    /** 人物/组织/场合/仪表盘弹窗与抽屉类低频组件 */
    "hub": ContactsChunkMount;
    "diary-footprint": ContactsChunkMount;
}

declare global {
    interface Window {
        __lvChunks?: Partial<ContactsChunkModuleMap>;
        __lvSiyuan?: unknown;
        __lvContactsSvelte?: unknown;
        __lvContactsSvelteInternalClient?: unknown;
        __lvContactsSvelteInitOperations?: unknown;
        __lvContactsSvelteReactivity?: unknown;
        __lvContactsNoticeKit?: unknown;
        __lvContactsShared?: Record<string, unknown>;
        __lvContactsLibs?: Record<string, unknown>;
    }
}

declare const __LV_VERSION__: string | undefined;
declare const __LV_BUILD_ID__: string | undefined;

const pending: Partial<Record<ContactsChunkName, Promise<ContactsChunkModuleMap[ContactsChunkName]>>> = {};

export function buildContactsChunkBaseCandidates(): string[] {
    const candidates: string[] = [];
    try {
        const base = resolveLvAssetBase("siyuan-contacts");
        if (base) candidates.push(base.endsWith("/") ? base : `${base}/`);
    } catch {}
    candidates.push("./plugins/siyuan-contacts/");
    candidates.push("./");
    return [...new Set(candidates)];
}

export function invalidateContactsChunk(name: ContactsChunkName): void {
    delete pending[name];
    if (typeof document !== "undefined" && typeof document.getElementById === "function") {
        document.getElementById(contactsChunkDomId("js", name))?.remove();
        document.getElementById(contactsChunkDomId("css", name))?.remove();
    }
    const registryKey = contactsChunkRegistryKey(name);
    const windowRegistry = typeof window !== "undefined"
        ? (window as unknown as { __lvChunks?: Record<string, unknown> }).__lvChunks
        : undefined;
    if (windowRegistry) delete windowRegistry[registryKey];
    const globalRegistry = (globalThis as { __lvChunks?: Record<string, unknown> }).__lvChunks;
    if (globalRegistry) delete globalRegistry[registryKey];
    if (name === "libs") {
        if (typeof window !== "undefined") delete window.__lvContactsLibs;
        delete (globalThis as { __lvContactsLibs?: Record<string, unknown> }).__lvContactsLibs;
    }
}

function injectCssLink(name: ContactsChunkName, baseUrl: string, version: string): void {
    if (typeof document === "undefined" || typeof document.getElementById !== "function") return;
    const id = contactsChunkDomId("css", name);
    const href = `${baseUrl}chunks/${name}.css?v=${encodeURIComponent(version)}`;
    const existing = document.getElementById(id) as HTMLLinkElement | null;
    if (existing) {
        const currentHref = existing.getAttribute("href");
        try {
            if (!currentHref || new URL(currentHref, document.baseURI).href === new URL(href, document.baseURI).href) {
                return;
            }
        } catch {
            if (currentHref === href) return;
        }
        existing.remove();
    }
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = href;
    (document.head || document.body)?.appendChild(link);
}

function injectChunkCss(name: ContactsChunkName, baseUrl: string, version: string): void {
    if (typeof document === "undefined") return;
    const shared = SHARED_CSS_CHUNK[name];
    if (shared && shared !== name) injectCssLink(shared, baseUrl, version);
    if (!CHUNKS_WITH_CSS.has(name)) return;
    injectCssLink(name, baseUrl, version);
}

function injectChunkScript(
    name: ContactsChunkName,
    baseUrl: string,
    version: string,
    timeoutMs = 15000,
): Promise<void> {
    return new Promise((resolve, reject) => {
        if (typeof document === "undefined" || typeof document.getElementById !== "function") {
            reject(new Error(`当前运行环境无 DOM，无法加载分包：${name}`));
            return;
        }
        const parent = document.head || document.body;
        if (!parent || typeof parent.appendChild !== "function") {
            reject(new Error(`页面容器不可用，无法挂载分包脚本：${name}`));
            return;
        }
        const id = contactsChunkDomId("js", name);
        const registryKey = contactsChunkRegistryKey(name);
        const src = `${baseUrl}chunks/${name}.js?v=${encodeURIComponent(version)}`;
        const existing = document.getElementById(id) as HTMLScriptElement | null;
        if (existing) {
            const currentSrc = existing.getAttribute("src");
            let sameSrc = !currentSrc || currentSrc === src;
            if (!sameSrc && currentSrc) {
                try {
                    sameSrc = new URL(currentSrc, document.baseURI).href === new URL(src, document.baseURI).href;
                } catch {}
            }
            const windowRegistry = (window as unknown as { __lvChunks?: Record<string, unknown> }).__lvChunks;
            if (sameSrc && windowRegistry?.[registryKey]) {
                resolve();
                return;
            }
            existing.remove();
            if (windowRegistry) {
                delete windowRegistry[registryKey];
            }
        }
        const script = document.createElement("script");
        script.id = id;
        script.src = src;
        script.async = false;
        const timer = setTimeout(() => {
            script.remove();
            reject(new Error(`关系图谱分包加载超时（${src}）`));
        }, timeoutMs);
        script.onload = () => {
            clearTimeout(timer);
            resolve();
        };
        script.onerror = () => {
            clearTimeout(timer);
            script.remove();
            reject(new Error(`关系图谱分包加载失败（${src}）`));
        };
        parent.appendChild(script);
    });
}

export interface LoadContactsChunkOptions {
    version?: string;
    timeoutMs?: number;
    baseCandidates?: readonly string[];
    scriptInjector?: (name: ContactsChunkName, baseUrl: string, version: string, timeoutMs: number) => Promise<void>;
    cssInjector?: (name: ContactsChunkName, baseUrl: string, version: string) => void;
}

export function loadContactsChunk<T extends ContactsChunkName>(
    name: T,
    options: LoadContactsChunkOptions = {},
): Promise<ContactsChunkModuleMap[T]> {
    const registry = ((typeof window !== "undefined"
        ? (window as unknown as { __lvChunks?: Record<string, unknown> }).__lvChunks
        : undefined) ?? (globalThis as { __lvChunks?: Record<string, unknown> }).__lvChunks);
    const registryKey = contactsChunkRegistryKey(name);
    if (registry?.[registryKey] && typeof registry[registryKey] === "object") {
        return Promise.resolve(registry[registryKey] as ContactsChunkModuleMap[T]);
    }
    return (pending[name] ??= (async () => {
        // 严守 chunk 加载顺序：注入任何 IIFE 分包脚本前必须确认主包共享桥已就绪，
        // 功能分包必须先完成共享 libs 分包加载并确认 __lvContactsLibs 就绪。
        assertContactsHostBridgeReady();
        if (name !== "libs") {
            await loadContactsChunk("libs", options);
            assertContactsLibsReady();
        }
        const version = resolveContactsChunkVersion(
            options.version,
            typeof __LV_BUILD_ID__ !== "undefined" ? __LV_BUILD_ID__ : undefined,
            typeof __LV_VERSION__ !== "undefined" ? __LV_VERSION__ : undefined,
        );
        const timeoutMs = options.timeoutMs ?? 15000;
        const bases = options.baseCandidates ? [...options.baseCandidates] : buildContactsChunkBaseCandidates();
        const runScript = options.scriptInjector ?? injectChunkScript;
        const runCss = options.cssInjector ?? injectChunkCss;

        let lastError: unknown;
        for (const baseUrl of bases) {
            try {
                await runScript(name, baseUrl, version, timeoutMs);
                const reg = ((typeof window !== "undefined"
                    ? (window as unknown as { __lvChunks?: Record<string, unknown> }).__lvChunks
                    : undefined) ?? (globalThis as { __lvChunks?: Record<string, unknown> }).__lvChunks);
                const mod = reg?.[registryKey];
                const isValid = name === "libs"
                    ? Boolean(mod && typeof mod === "object" && Array.isArray((mod as ContactsLibsChunkModule).shared))
                    : Boolean(mod && typeof mod === "object" && typeof (mod as ContactsChunkMount).mount === "function");
                if (!isValid) {
                    lastError = new Error(`关系图谱分包缺少有效注册导出：${name}（${baseUrl}）`);
                    continue;
                }
                if (name === "libs") {
                    assertContactsLibsReady();
                    runCss(name, baseUrl, version);
                } else {
                    runCss(name, baseUrl, version);
                }
                return mod as ContactsChunkModuleMap[T];
            } catch (err) {
                lastError = err;
            }
        }
        invalidateContactsChunk(name);
        throw lastError instanceof Error
            ? lastError
            : new Error(`关系图谱分包加载失败：${name}`);
    })().catch((err) => {
        delete pending[name];
        throw err;
    })) as Promise<ContactsChunkModuleMap[T]>;
}
