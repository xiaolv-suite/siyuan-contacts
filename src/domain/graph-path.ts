import { compareGraphIds } from "./graph.ts";
import type { GraphEdgeKind, PersonGraph } from "./graph.ts";

export interface GraphPathOptions {
    /** 除 related 外，允许参与寻路/二度遍历的边类型（如 introducer、member、co_occurrence）。 */
    includeKinds?: readonly GraphEdgeKind[];
    /** 是否允许 formal related 边参与；默认 true（关闭后仅由 includeKinds 决定）。 */
    includeRelated?: boolean;
    /** 最短路径最大跳数；未设置或非有限数时不限制。0 仅允许同一人。 */
    maxHops?: number;
}

function allowedKinds(options?: GraphPathOptions): Set<string> {
    const kinds = new Set<string>();
    if (options?.includeRelated !== false) kinds.add("related");
    for (const kind of options?.includeKinds ?? []) {
        if (typeof kind === "string" && kind) kinds.add(kind);
    }
    return kinds;
}

function hopLimit(options?: GraphPathOptions): number {
    const raw = options?.maxHops;
    return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : Number.POSITIVE_INFINITY;
}

function adjacency(graph: PersonGraph, options?: GraphPathOptions): Map<string, string[]> {
    const allowed = allowedKinds(options);
    const neighbors = new Map(graph.nodes.map((node) => [node.id, new Set<string>()]));
    for (const edge of graph.edges) {
        const kind = edge.kind ?? "related";
        if (!allowed.has(kind)) continue;
        if (edge.source === edge.target || !neighbors.has(edge.source) || !neighbors.has(edge.target)) continue;
        neighbors.get(edge.source)!.add(edge.target);
        neighbors.get(edge.target)!.add(edge.source);
    }
    return new Map([...neighbors].map(([id, values]) => [id, [...values].sort(compareGraphIds)]));
}

/** 严格二度邻接：排除中心与直接联系人，不改变输入图。 */
export function secondDegreeGraphIds(graph: PersonGraph, sourceId: string, options?: GraphPathOptions): string[] {
    const neighbors = adjacency(graph, options);
    const direct = new Set(neighbors.get(sourceId) ?? []);
    const second = new Set<string>();
    for (const neighbor of direct) {
        for (const target of neighbors.get(neighbor) ?? []) {
            if (target !== sourceId && !direct.has(target)) second.add(target);
        }
    }
    return [...second].sort(compareGraphIds);
}

/** 无权无向关系的最短链路；无路径/端点缺失/超过 maxHops 返回空数组，不改变输入图。 */
export function shortestGraphPath(
    graph: PersonGraph,
    sourceId: string,
    targetId: string,
    options?: GraphPathOptions,
): string[] {
    const neighbors = adjacency(graph, options);
    if (!neighbors.has(sourceId) || !neighbors.has(targetId)) return [];
    const limit = hopLimit(options);
    const parents = new Map<string, string | null>([[sourceId, null]]);
    const depths = new Map<string, number>([[sourceId, 0]]);
    const queue = [sourceId];
    for (let offset = 0; offset < queue.length; offset += 1) {
        const current = queue[offset];
        if (current === targetId) {
            const path: string[] = [];
            let cursor: string | null = targetId;
            while (cursor !== null) {
                path.push(cursor);
                cursor = parents.get(cursor) ?? null;
            }
            return path.reverse();
        }
        const depth = depths.get(current) ?? 0;
        if (depth >= limit) continue;
        for (const neighbor of neighbors.get(current) ?? []) {
            if (parents.has(neighbor)) continue;
            parents.set(neighbor, current);
            depths.set(neighbor, depth + 1);
            queue.push(neighbor);
        }
    }
    return [];
}
