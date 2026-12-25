/**
 * 关系图谱分包宿主桥接（运行于主包 shell 上下文）：
 * 让按需加载的 chunks/relation-graph.js 直接复用主包的名册缓存、插件存储绑定（别名/资料/亲属/本人身份）、
 * 通知中心、诊断日志与闪卡桥，避免分包重复打包或发生多实例状态分裂。
 */
import type { Plugin } from "siyuan";
import { loadGraphSources, loadGraphReferences } from "../../services/graph-query";
import { addRelation } from "../../services/relations";
import { removeRelation } from "../../services/relations";
import { loadContactAliasIndex } from "../../services/contact-aliases";
import {
    loadRelationEdgeMeta,
    removeRelationEdgeMeta,
    saveRelationEdgeMeta,
} from "../../services/relation-meta";
import { emitDataChanged } from "../../libs/data-events";
import { lvNotify, pushDiagError } from "../../libs/lv-notice-kit";
import { pushFlashcardSafely } from "../../libs/ecosystem-bridge-kit";
import { getContactsBridgeCallerProof } from "../../services/bridge-caller-proof";

function resolveHostPlugin(plugin?: unknown): Plugin {
    const usable = (candidate: unknown): candidate is Plugin =>
        Boolean(candidate) && typeof (candidate as Plugin).loadData === "function" && typeof (candidate as Plugin).saveData === "function";
    if (usable(plugin)) return plugin;
    const host = globalThis as { window?: { siyuan?: { ws?: { app?: { plugins?: unknown[] } } } } };
    const plugins = host.window?.siyuan?.ws?.app?.plugins;
    if (Array.isArray(plugins)) {
        const candidates = plugins.filter(usable);
        const hit = candidates.find((item) => (item as { name?: unknown }).name === "siyuan-contacts") ?? candidates[0];
        if (hit) return hit;
    }
    throw new Error("关系边补充信息宿主插件尚未就绪，请重新加载人脉插件后重试");
}

export interface RelationGraphHostBridge {
    loadGraphSources: typeof loadGraphSources;
    loadGraphReferences: typeof loadGraphReferences;
    addRelation: typeof addRelation;
    removeRelation: typeof removeRelation;
    loadRelationEdgeMeta: (plugin?: unknown) => ReturnType<typeof loadRelationEdgeMeta>;
    saveRelationEdgeMeta: (plugin: unknown, input: Parameters<typeof saveRelationEdgeMeta>[1]) => ReturnType<typeof saveRelationEdgeMeta>;
    removeRelationEdgeMeta: (plugin: unknown, firstDocId: string, secondDocId: string) => ReturnType<typeof removeRelationEdgeMeta>;
    emitDataChanged: typeof emitDataChanged;
    loadAliasIndex: typeof loadContactAliasIndex;
    notifyCapsule: (options: {
        source: string;
        message: string;
        level?: "info" | "success" | "warn" | "error";
        duration?: number;
        archive?: boolean;
    }) => void;
    pushDiagError: typeof pushDiagError;
    pushFlashcardSafely: typeof pushFlashcardSafely;
    getBridgeCallerProof: typeof getContactsBridgeCallerProof;
}

export function createRelationGraphHostBridge(): RelationGraphHostBridge {
    return {
        loadGraphSources,
        loadGraphReferences,
        addRelation,
        removeRelation,
        loadRelationEdgeMeta: (plugin?: unknown) => loadRelationEdgeMeta(resolveHostPlugin(plugin)),
        saveRelationEdgeMeta: (plugin: unknown, input: Parameters<typeof saveRelationEdgeMeta>[1]) =>
            saveRelationEdgeMeta(resolveHostPlugin(plugin), input),
        removeRelationEdgeMeta: (plugin: unknown, firstDocId: string, secondDocId: string) =>
            removeRelationEdgeMeta(resolveHostPlugin(plugin), firstDocId, secondDocId),
        emitDataChanged,
        loadAliasIndex: loadContactAliasIndex,
        notifyCapsule: (options) => lvNotify.capsule(options),
        pushDiagError,
        pushFlashcardSafely: (options) => pushFlashcardSafely({ ...options, callerProof: options.callerProof ?? getContactsBridgeCallerProof() }),
        getBridgeCallerProof: getContactsBridgeCallerProof,
    };
}
