/**
 * Cytoscape 图谱增量更新纯函数：
 * 分离「拓扑增删（需更新节点/边与布局）」与「时间轴/图例显隐（O(1) 批量切换 class，免销毁重建与重排）」。
 */
import type { GraphEdge, GraphNode, PersonGraph } from "./graph.ts";

export function graphEdgeElementId(edge: Pick<GraphEdge, "source" | "target" | "kind" | "memberStatus">): string {
    return `${edge.kind ?? "related"}:${edge.memberStatus ?? ""}:${edge.source}->${edge.target}`;
}

export interface GraphTopologyDiff {
    addedNodes: GraphNode[];
    removedNodeIds: string[];
    addedEdges: GraphEdge[];
    removedEdgeIds: string[];
    topologyChanged: boolean;
}

export function computeGraphTopologyDiff(
    existingNodeIds: ReadonlySet<string>,
    existingEdgeIds: ReadonlySet<string>,
    nextGraph: PersonGraph,
): GraphTopologyDiff {
    const nextNodeIds = new Set<string>();
    const addedNodes: GraphNode[] = [];
    for (const node of nextGraph.nodes) {
        nextNodeIds.add(node.id);
        if (!existingNodeIds.has(node.id)) {
            addedNodes.push(node);
        }
    }
    const removedNodeIds: string[] = [];
    for (const id of existingNodeIds) {
        if (!nextNodeIds.has(id)) {
            removedNodeIds.push(id);
        }
    }

    const nextEdgeIds = new Set<string>();
    const addedEdges: GraphEdge[] = [];
    for (const edge of nextGraph.edges) {
        const edgeId = graphEdgeElementId(edge);
        nextEdgeIds.add(edgeId);
        if (!existingEdgeIds.has(edgeId)) {
            addedEdges.push(edge);
        }
    }
    const removedEdgeIds: string[] = [];
    for (const id of existingEdgeIds) {
        if (!nextEdgeIds.has(id)) {
            removedEdgeIds.push(id);
        }
    }

    const topologyChanged =
        addedNodes.length > 0 ||
        removedNodeIds.length > 0 ||
        addedEdges.length > 0 ||
        removedEdgeIds.length > 0;

    return {
        addedNodes,
        removedNodeIds,
        addedEdges,
        removedEdgeIds,
        topologyChanged,
    };
}

export interface GraphVisibilityState {
    visibleNodeIds: Set<string>;
    visibleEdgeIds: Set<string>;
}

export function computeGraphVisibilityState(displayGraph: PersonGraph): GraphVisibilityState {
    const visibleNodeIds = new Set<string>();
    for (const node of displayGraph.nodes) {
        visibleNodeIds.add(node.id);
    }
    const visibleEdgeIds = new Set<string>();
    for (const edge of displayGraph.edges) {
        visibleEdgeIds.add(graphEdgeElementId(edge));
    }
    return { visibleNodeIds, visibleEdgeIds };
}
