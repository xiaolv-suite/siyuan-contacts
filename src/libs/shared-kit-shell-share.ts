/**
 * W5-B2 路径 C 第三轮（contacts 共享 kit 库去重）：
 * 主包启动时把内联的 lv-ai-gate 写入 canonical sharedSlots（plugin.siyuan-contacts.lv-ai-gate），
 * 供 chunks/libs.js 的虚拟代理读取，避免 libs 分包再重复内联一份 lv-ai-gate。
 *
 * 约束：只共享 libs 图实际消费的值导出（4 项）；不新增任何 window 字符串全局键 / __LV_*__ 全局。
 */
import { writeSharedSlot } from "./core/lv-shared-slots";
import { CONTACTS_AI_GATE_SHARED_SLOT } from "./shared-kit-shared-slot";
import {
    LvAiPolicyBlockedError,
    assertLvAiChannelAllowed,
    isLvPluginSharedKeyAllowed,
    resolveLvAiDestinationLabel,
} from "./lv-ai-gate";

export const contactsSharedKitRegistries: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    [
        CONTACTS_AI_GATE_SHARED_SLOT,
        {
            LvAiPolicyBlockedError,
            assertLvAiChannelAllowed,
            isLvPluginSharedKeyAllowed,
            resolveLvAiDestinationLabel,
        },
    ],
];

/** 主包 index.js 启动时同步执行（模块顶层副作用）；幂等，重复调用只是覆盖同 owner 同版本槽。 */
export function installContactsSharedKitSlots(): void {
    const host = (typeof globalThis !== "undefined" ? globalThis : window) as unknown as Record<string | symbol, unknown>;
    for (const [slot, value] of contactsSharedKitRegistries) {
        try {
            writeSharedSlot(host, slot, value, { ownerId: "siyuan-contacts", version: 1 });
        } catch (err) {
            /* 共享槽写入失败不阻塞主包启动；libs 代理会按缺失降级 */
            console.warn(`[siyuan-contacts] shared slot write failed: ${slot}`, err);
        }
    }
}

installContactsSharedKitSlots();
