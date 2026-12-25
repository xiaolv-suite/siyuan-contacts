/**
 * 关系图谱分包宿主桥接（运行于主包 shell 上下文）：
 * 让按需加载的 chunks/relation-graph.js 直接复用主包的名册缓存、插件存储绑定（别名/资料/亲属/本人身份）、
 * 通知中心、诊断日志与闪卡桥，避免分包重复打包或发生多实例状态分裂。
 */
import { loadGraphSources, loadGraphReferences } from "../../services/graph-query";
import { addRelation } from "../../services/relations";
import { removeRelation } from "../../services/relations";
import { loadContactAliasIndex } from "../../services/contact-aliases";
import { emitDataChanged } from "../../libs/data-events";
import { lvNotify, pushDiagError } from "../../libs/lv-notice-kit";
import { pushFlashcardSafely } from "../../libs/ecosystem-bridge-kit";
import { getContactsBridgeCallerProof } from "../../services/bridge-caller-proof";

export interface RelationGraphHostBridge {
    loadGraphSources: typeof loadGraphSources;
    loadGraphReferences: typeof loadGraphReferences;
    addRelation: typeof addRelation;
    removeRelation: typeof removeRelation;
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
        emitDataChanged,
        loadAliasIndex: loadContactAliasIndex,
        notifyCapsule: (options) => lvNotify.capsule(options),
        pushDiagError,
        pushFlashcardSafely: (options) => pushFlashcardSafely({ ...options, callerProof: options.callerProof ?? getContactsBridgeCallerProof() }),
        getBridgeCallerProof: getContactsBridgeCallerProof,
    };
}
