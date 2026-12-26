import { compareGraphIds } from "./graph.ts";
import type { GraphEdge, GraphEdgeKind, PersonGraph } from "./graph.ts";

export interface GraphPathOptions {
    /** 除 related 外，允许参与寻路/二度遍历的边类型（如 introducer、member、co_occurrence）。 */
    includeKinds?: readonly GraphEdgeKind[];
    /** 是否允许 formal related 边参与；默认 true（关闭后仅由 includeKinds 决定）。 */
    includeRelated?: boolean;
    /** 最短路径最大跳数；未设置或非有限数时不限制。0 仅允许同一人。 */
    maxHops?: number;
    /** 可选：按端点组合覆盖每跳标签/依据（键为 `${from}|${to}` 或 `${to}|${from}`）。 */
    edgeLabels?: ReadonlyMap<string, string>;
}

export interface GraphPathEdgeHop {
    from: string;
    to: string;
    kind: GraphEdgeKind;
    memberStatus?: GraphEdge["memberStatus"];
    coCount?: number;
    /** 关系标签（优先调用方提供的 edgeLabels，否则按边类型生成中文标签） */
    label: string;
    /** 关系依据（共同组织 / 同场活动次数 / 引荐链路 / 正式关系等） */
    evidence: string;
}

export interface GraphPathWithEdges {
    nodeIds: string[];
    hops: GraphPathEdgeHop[];
}

const EDGE_PRIORITY: Record<string, number> = {
    related: 0,
    introducer: 1,
    member: 2,
    co_occurrence: 3,
    ref: 4,
};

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

type WeightedEdge = { to: string; edge: GraphEdge };

function adjacency(graph: PersonGraph, options?: GraphPathOptions): Map<string, WeightedEdge[]> {
    const allowed = allowedKinds(options);
    const neighbors = new Map<string, Map<string, WeightedEdge>>(
        graph.nodes.map((node) => [node.id, new Map<string, WeightedEdge>()]),
    );
    for (const edge of graph.edges) {
        const kind = edge.kind ?? "related";
        if (!allowed.has(kind)) continue;
        if (edge.source === edge.target || !neighbors.has(edge.source) || !neighbors.has(edge.target)) continue;
        const put = (from: string, to: string) => {
            const bucket = neighbors.get(from)!;
            const existing = bucket.get(to);
            const currentPriority = existing ? (EDGE_PRIORITY[existing.edge.kind ?? "related"] ?? 99) : Number.POSITIVE_INFINITY;
            const nextPriority = EDGE_PRIORITY[kind] ?? 99;
            if (!existing || nextPriority < currentPriority) bucket.set(to, { to, edge });
        };
        put(edge.source, edge.target);
        put(edge.target, edge.source);
    }
    return new Map([...neighbors].map(([id, bucket]) => [
        id,
        [...bucket.values()].sort((left, right) => compareGraphIds(left.to, right.to)),
    ]));
}

function defaultHopLabel(edge: GraphEdge): string {
    const kind = edge.kind ?? "related";
    if (kind === "related") return "正式关系";
    if (kind === "introducer") return "引荐关系";
    if (kind === "member") {
        if (edge.memberStatus === "active") return "当前共同组织";
        if (edge.memberStatus === "former") return "历史共同组织";
        return "共同组织";
    }
    if (kind === "co_occurrence") return "同场活动";
    return "文档引用";
}

function defaultHopEvidence(edge: GraphEdge): string {
    const kind = edge.kind ?? "related";
    if (kind === "member") {
        if (edge.memberStatus === "active") return "组织成员（当前）";
        if (edge.memberStatus === "former") return "组织成员（历史）";
        if (edge.memberStatus === "mixed") return "组织成员（当前与历史）";
        return "组织成员";
    }
    if (kind === "co_occurrence") return `共同出席 ${Math.max(1, edge.coCount ?? 1)} 次`;
    if (kind === "introducer") return "引荐链路";
    if (kind === "ref") return "文档引用";
    return "正式关系";
}

function hopDetail(edge: GraphEdge, from: string, to: string, options?: GraphPathOptions): { label: string; evidence: string } {
    const custom = options?.edgeLabels?.get(`${from}|${to}`) ?? options?.edgeLabels?.get(`${to}|${from}`);
    const baseLabel = defaultHopLabel(edge);
    const baseEvidence = defaultHopEvidence(edge);
    if (!custom) return { label: baseLabel, evidence: baseEvidence };
    const kind = edge.kind ?? "related";
    if (kind === "related") return { label: custom, evidence: `正式关系 · ${custom}` };
    if (kind === "member") return { label: custom, evidence: `${baseEvidence} · ${custom}` };
    if (kind === "co_occurrence") return { label: custom, evidence: `${baseEvidence} · ${custom}` };
    return { label: custom, evidence: custom };
}

/** 严格二度邻接：排除中心与直接联系人，不改变输入图。 */
export function secondDegreeGraphIds(graph: PersonGraph, sourceId: string, options?: GraphPathOptions): string[] {
    const neighbors = adjacency(graph, options);
    const direct = new Set((neighbors.get(sourceId) ?? []).map((entry) => entry.to));
    const second = new Set<string>();
    for (const neighbor of direct) {
        for (const entry of neighbors.get(neighbor) ?? []) {
            if (entry.to !== sourceId && !direct.has(entry.to)) second.add(entry.to);
        }
    }
    return [...second].sort(compareGraphIds);
}

/** 无权无向关系的最短链路，并要求每跳携带边类型与关系依据；无路径/端点缺失/超过 maxHops 返回空结果，不改变输入图。 */
export function shortestGraphPathWithEdges(
    graph: PersonGraph,
    sourceId: string,
    targetId: string,
    options?: GraphPathOptions,
): GraphPathWithEdges {
    const neighbors = adjacency(graph, options);
    if (!neighbors.has(sourceId) || !neighbors.has(targetId)) return { nodeIds: [], hops: [] };
    const limit = hopLimit(options);
    type Parent = { prev: string; edge: GraphEdge } | null;
    const parents = new Map<string, Parent>([[sourceId, null]]);
    const depths = new Map<string, number>([[sourceId, 0]]);
    const queue = [sourceId];
    let found = sourceId === targetId;
    for (let offset = 0; offset < queue.length && !found; offset += 1) {
        const current = queue[offset];
        const depth = depths.get(current) ?? 0;
        if (depth >= limit) continue;
        for (const entry of neighbors.get(current) ?? []) {
            if (parents.has(entry.to)) continue;
            parents.set(entry.to, { prev: current, edge: entry.edge });
            depths.set(entry.to, depth + 1);
            if (entry.to === targetId) {
                found = true;
                break;
            }
            queue.push(entry.to);
        }
    }
    if (!found) return { nodeIds: [], hops: [] };
    const nodeIds: string[] = [];
    const hops: GraphPathEdgeHop[] = [];
    let cursor: string | null = targetId;
    while (cursor !== null) {
        nodeIds.push(cursor);
        const parent: Parent = parents.get(cursor) ?? null;
        if (!parent) break;
        const edge = parent.edge;
        const kind = (edge.kind ?? "related") as GraphEdgeKind;
        const detail = hopDetail(edge, parent.prev, cursor, options);
        hops.push({
            from: parent.prev,
            to: cursor,
            kind,
            ...(edge.memberStatus ? { memberStatus: edge.memberStatus } : {}),
            ...(edge.coCount !== undefined ? { coCount: edge.coCount } : {}),
            label: detail.label,
            evidence: detail.evidence,
        });
        cursor = parent.prev;
    }
    nodeIds.reverse();
    hops.reverse();
    return { nodeIds, hops };
}

/** 兼容旧 API：仅返回最短链路节点 ID 列表。 */
export function shortestGraphPath(
    graph: PersonGraph,
    sourceId: string,
    targetId: string,
    options?: GraphPathOptions,
): string[] {
    return shortestGraphPathWithEdges(graph, sourceId, targetId, options).nodeIds;
}
