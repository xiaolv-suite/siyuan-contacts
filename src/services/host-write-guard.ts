/**
 * 宿主只读收口守卫：只读宿主下所有用户数据写入 fail-closed，抛统一中文提示；
 * 插件本地设置保存（plugin.saveData / data/storage.ts）不经过此守卫，保持可用。
 */
import { isHostReadOnly, hostReadOnlyMessage } from "../libs/core/lv-host-readonly";
import { t as runtimeText } from "../shared/i18n-runtime";

export function isHostWriteBlocked(): boolean {
    return isHostReadOnly();
}

export function hostWriteBlockedMessage(): string {
    return hostReadOnlyMessage((key, fallback) => runtimeText(key, fallback));
}

export function assertHostWritable(): void {
    if (isHostReadOnly()) throw new Error(hostWriteBlockedMessage());
}
