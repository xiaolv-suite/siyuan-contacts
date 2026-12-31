// 薄适配：只读内核传输实现归位共享 kit `core/lv-kernel-readonly.ts`（T-W2-17）。
// 保留人脉既有导出名与最小五方法传输面（写 MCP 测试只用这五个方法构造 mock）。
import {
    createKernelReadonlyTransport as createSharedKernelReadonlyTransport,
    type KernelReadonlyApiLike,
    type KernelReadonlyAttributeKey,
    type KernelReadonlyAttributeView,
    type KernelReadonlyAvCell,
    type KernelReadonlyAvColumn,
    type KernelReadonlyAvRow,
    type KernelReadonlyFetchInit,
    type KernelReadonlyFetchResponseLike,
    type KernelReadonlyNotebook,
    type KernelReadonlyStorageLike,
    type KernelReadonlyStorageObjectLike,
    type KernelReadonlyTransport as SharedKernelReadonlyTransport,
} from "../libs/core/lv-kernel-readonly";

export type {
    KernelReadonlyApiLike,
    KernelReadonlyAttributeKey,
    KernelReadonlyAttributeView,
    KernelReadonlyAvCell,
    KernelReadonlyAvColumn,
    KernelReadonlyAvRow,
    KernelReadonlyFetchInit,
    KernelReadonlyFetchResponseLike,
    KernelReadonlyNotebook,
    KernelReadonlyStorageLike,
    KernelReadonlyStorageObjectLike,
};

/** 兼容旧名：旧适配器把存储对象类型称为 StorageDataLike。 */
export type KernelReadonlyStorageDataLike = KernelReadonlyStorageObjectLike;

export type KernelReadonlyTransport = Pick<
    SharedKernelReadonlyTransport,
    "storageJson" | "sqlRows" | "notebooks" | "renderAttributeView" | "attributeViewKeys"
>;

export function createKernelReadonlyTransport(api: KernelReadonlyApiLike): KernelReadonlyTransport {
    const transport = createSharedKernelReadonlyTransport(api);
    return {
        storageJson: transport.storageJson,
        sqlRows: transport.sqlRows,
        notebooks: transport.notebooks,
        renderAttributeView: transport.renderAttributeView,
        attributeViewKeys: transport.attributeViewKeys,
    };
}
