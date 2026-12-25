/**
 * 确定性 IIFE 懒加载分包器（参考小驴闪卡 / 小驴考试已验证方案）：
 * - 通过 <script> 与 <link> 离线按需加载 dist/chunks/<name>.js(.css)，零 eval/CSP 依赖；
 * - 优先使用 resolveLvAssetBase("siyuan-contacts") 根绝对路径（适配 Electron /stage/build/app/ 与移动 WebView），
 *   并兼容相对路径回退（./plugins/siyuan-contacts/、./）；
 * - 加载失败、超时或注册表缺失时清理脏节点并抛出明确错误，绝不静默假装为空，支持用户点击重试重新请求。
 */
import { resolveLvAssetBase } from "./lv-asset-base.ts";
import { resolveContactsChunkVersion } from "../domain/chunk-version.ts";

export type ContactsChunkName = "relation-graph" | "offline-map" | "contacts-lowfreq";

const CHUNKS_WITH_CSS = new Set<ContactsChunkName>(["relation-graph", "contacts-lowfreq"]);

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

export interface ContactsChunkModuleMap {
    "relation-graph": ContactsChunkMount;
    "offline-map": ContactsChunkMount;
    /** 设置页 + 低频弹窗：mount(target, { name, props }) 按注册名挂载子组件 */
    "contacts-lowfreq": ContactsChunkMount;
}

declare global {
    interface Window {
        __lvChunks?: Partial<ContactsChunkModuleMap>;
        __lvSiyuan?: unknown;
    }
}

declare const __LV_VERSION__: string | undefined;
declare const __LV_BUILD_ID__: string | undefined;

const pending: Partial<Record<ContactsChunkName, Promise<ContactsChunkMount>>> = {};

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
        document.getElementById(`lv-chunk-js-${name}`)?.remove();
        document.getElementById(`lv-chunk-css-${name}`)?.remove();
    }
    if (typeof window !== "undefined" && window.__lvChunks) {
        delete window.__lvChunks[name];
    }
}

function injectChunkCss(name: ContactsChunkName, baseUrl: string, version: string): void {
    if (!CHUNKS_WITH_CSS.has(name)) return;
    if (typeof document === "undefined") return;
    const id = `lv-chunk-css-${name}`;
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

function injectChunkScript(
    name: ContactsChunkName,
    baseUrl: string,
    version: string,
    timeoutMs = 15000,
): Promise<void> {
    return new Promise((resolve, reject) => {
        if (typeof document === "undefined") {
            reject(new Error(`当前运行环境无 DOM，无法加载分包：${name}`));
            return;
        }
        const parent = document.head || document.body;
        if (!parent || typeof parent.appendChild !== "function") {
            reject(new Error(`页面容器不可用，无法挂载分包脚本：${name}`));
            return;
        }
        const id = `lv-chunk-js-${name}`;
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
            if (sameSrc && window.__lvChunks?.[name]) {
                resolve();
                return;
            }
            existing.remove();
            if (window.__lvChunks) {
                delete window.__lvChunks[name];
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
    const registry = (typeof window !== "undefined" ? window.__lvChunks : undefined)
        ?? (globalThis as { __lvChunks?: Partial<ContactsChunkModuleMap> }).__lvChunks;
    if (registry?.[name] && typeof registry[name] === "object") {
        return Promise.resolve(registry[name] as ContactsChunkModuleMap[T]);
    }
    return (pending[name] ??= (async () => {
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
                const reg = typeof window !== "undefined" ? window.__lvChunks : undefined;
                const mod = reg?.[name];
                if (!mod || typeof mod !== "object" || typeof mod.mount !== "function") {
                    lastError = new Error(`关系图谱分包缺少有效注册导出：${name}（${baseUrl}）`);
                    continue;
                }
                runCss(name, baseUrl, version);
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
