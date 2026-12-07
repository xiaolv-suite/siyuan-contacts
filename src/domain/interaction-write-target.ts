import type { InteractionWriteTarget } from "./model.ts";

export type InteractionDocWriteMode = "sql" | "static";

export interface InteractionWritePlan {
    /** 是否写当日日记。 */
    readonly daily: boolean;
    /** 人物文档落点：sql 动态汇总 / static 受控静态区 / null 不写。 */
    readonly doc: InteractionDocWriteMode | null;
}

/**
 * 互动写入三态的唯一决策点：
 * - diary（默认）：写当日日记 + 人物文档 SQL 汇总；
 * - profile：不写日记，只写人物文档受控静态区；
 * - off：不写任何思源文档，仅插件 store。
 * `source === "diary"` 与显式 skip 标志只影响日记落点，不改变人物文档策略。
 */
export function resolveInteractionWritePlan(
    target: InteractionWriteTarget | undefined,
    options?: { source?: string; skipDailyNoteSync?: boolean; skipDocSync?: boolean },
): InteractionWritePlan {
    const resolved = target ?? "diary";
    const skipDaily = options?.skipDailyNoteSync ?? options?.source === "diary";
    const daily = resolved === "diary" && !skipDaily;
    if (options?.skipDocSync || resolved === "off") return { daily, doc: null };
    return { daily, doc: resolved === "profile" ? "static" : "sql" };
}
