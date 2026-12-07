/** 插件工作区的安全状态。恢复状态下不得继续使用旧的原生锚点。 */
export type WorkspaceStateKind =
    | "uninitialized"
    | "ready"
    | "settings-invalid"
    | "settings-read-failed"
    | "anchor-missing"
    | "anchor-unknown"
    /** 思源正在应用同步改动：非阻断态，插件会退避自动重读。 */
    | "syncing";

export interface WorkspaceState {
    readonly kind: WorkspaceStateKind;
    /** 面向日志/恢复界面的诊断信息，不包含可执行请求参数。 */
    readonly message?: string;
}
