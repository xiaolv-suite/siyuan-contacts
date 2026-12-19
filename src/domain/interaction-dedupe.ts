/**
 * 反链转录互动的兼容去重（纯函数，读取投影侧，不改写事件存储）。
 *
 * 旧版提及查询同时命中列表项容器（blocks.type='i'）与其内部段落（type='p'），
 * 同一条反链会被转录成两条 externalRef=block:<id> 的事件。修复采集口径后，
 * 这里只清理“容器块事件 + 同人物/同来源/同日本身已有后代块事件”的重复投影：
 * - 依赖内核核实的块祖先关系（blockId -> 祖先 ID 列表），不做文本相似度合并；
 * - 不同块（无祖先关系）、不同人物/来源/日期的事件一律保留；
 * - 仅影响展示投影，存储中的原始事件与墓碑保持不动。
 */
import type { InteractionEvent } from "./interactions.ts";

/** 块 ID -> 祖先块 ID 列表（父、祖父……，不含自身） */
export type BlockAncestorIndex = Readonly<Record<string, readonly string[]>>;

function blockIdFromExternalRef(event: InteractionEvent): string | undefined {
    const ref = event.externalRef;
    if (typeof ref !== "string" || !ref.startsWith("block:")) return undefined;
    const blockId = ref.slice("block:".length);
    return blockId || undefined;
}

function duplicateBucketKey(event: InteractionEvent): string {
    return `${event.personDocId}\n${event.source}\n${event.localDate}`;
}

/** 只为“同人物+同来源+同日”存在多条 block 转录事件的分组解析祖先关系，尽量避免额外 SQL。 */
export function collectAncestryLookupBlockIds(events: readonly InteractionEvent[]): string[] {
    const buckets = new Map<string, Set<string>>();
    for (const event of events) {
        const blockId = blockIdFromExternalRef(event);
        if (!blockId) continue;
        const key = duplicateBucketKey(event);
        let set = buckets.get(key);
        if (!set) {
            set = new Set<string>();
            buckets.set(key, set);
        }
        set.add(blockId);
    }
    const ids = new Set<string>();
    for (const set of buckets.values()) {
        if (set.size < 2) continue;
        for (const id of set) ids.add(id);
    }
    return [...ids];
}

interface BlockEventRef {
    event: InteractionEvent;
    blockId: string;
    index: number;
}

/**
 * 读取投影去重：若事件 A 的块是事件 B 的祖先块（同一人物、来源与本地日），
 * A 只是容器块产生的重复投影，丢弃 A；叶子块 B 保留。其余事件原样保留。
 */
export function dedupeBacklinkDerivedInteractions(
    events: readonly InteractionEvent[],
    ancestors: BlockAncestorIndex,
): InteractionEvent[] {
    const byBucket = new Map<string, BlockEventRef[]>();
    let blockEventCount = 0;
    events.forEach((event, index) => {
        const blockId = blockIdFromExternalRef(event);
        if (!blockId) return;
        blockEventCount += 1;
        const key = duplicateBucketKey(event);
        const item: BlockEventRef = { event, blockId, index };
        const list = byBucket.get(key);
        if (list) list.push(item);
        else byBucket.set(key, [item]);
    });
    if (blockEventCount < 2) return [...events];

    const dropped = new Set<string>();
    for (const group of byBucket.values()) {
        if (group.length < 2) continue;
        for (const a of group) {
            for (const b of group) {
                if (a === b) continue;
                if (a.blockId === b.blockId) {
                    // 同一块的历史重复事件：保留最早出现的一条，其余视为重复。
                    if (a.index > b.index) dropped.add(a.event.id);
                    continue;
                }
                const ancestorsOfB = ancestors[b.blockId];
                if (ancestorsOfB && ancestorsOfB.includes(a.blockId)) {
                    // a 的块是 b 的祖先（例如列表项容器 vs 内部段落）：丢弃容器投影。
                    dropped.add(a.event.id);
                    break;
                }
            }
        }
    }
    return dropped.size === 0 ? [...events] : events.filter((event) => !dropped.has(event.id));
}
