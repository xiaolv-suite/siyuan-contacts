/**
 * 人脉网络核心枢纽与跨界桥梁人分析引擎（E-55）：
 * 纯函数图算法，基于人脉拓扑结构挖掘超级连接者（Super-Connectors）与跨圈层桥梁人（Bridge Connectors）。
 * 纯函数：无 DOM、无 IO，node --test 直接可测。
 */
import type { ContactSummary } from "./person.ts";
import type { PersonGraph } from "./graph.ts";
import { extractNormalizedRegion } from "./region.ts";

export interface NetworkHubsOptions {
    /** 可选：纳入组织成员边（person↔org），默认 false 保持仅 related 口径 */
    includeOrganizations?: boolean;
    /** 可选：纳入初识引荐边，默认 false */
    includeIntroducer?: boolean;
    /** 可选：纳入共同出席/共现弱联系边，默认 false */
    includeCoOccurrence?: boolean;
}

export interface NetworkHubItem {
    docId: string;
    person: ContactSummary;
    degree: number;
    bridgedGroups: string[];
    bridgedCities: string[];
    isBridge: boolean;
    bridgeScore: number;
    connectedPersonDocIds: string[];
}

export interface NetworkHubsSummary {
    totalNodes: number;
    totalEdges: number;
    density: number; // 0–1 网络连接紧密度
    topHubs: NetworkHubItem[]; // 完整列表，按连接度降序
    bridgeConnectors: NetworkHubItem[]; // 完整列表，跨圈层桥梁人（度数≥2 且跨 ≥2 个不同圈层），按桥梁评分降序
    totalTopHubs: number;
    totalBridgeConnectors: number;
    isolatedCount: number;
}

/**
 * 纯函数：计算人脉网络枢纽与跨圈层引荐桥梁人。
 * 跨圈层桥梁人必须满足 degree >= 2 且覆盖至少 2 个不同分组；
 * 默认仅 related 边，可通过选项额外纳入组织成员、引荐与共现弱联系边。
 */
export function computeNetworkHubsSummary(
    people: readonly ContactSummary[],
    graph: PersonGraph,
    options: NetworkHubsOptions = {},
): NetworkHubsSummary {
    const graphNodeIds = graph.nodes.length > 0 ? new Set(graph.nodes.map((n) => n.id)) : null;
    const scopedPeople = graphNodeIds
        ? people.filter((p) => graphNodeIds.has(p.docId))
        : people;
    const peopleByDocId = new Map(scopedPeople.map((p) => [p.docId, p]));
    const itemToDoc = new Map(scopedPeople.map((p) => [p.itemId, p.docId]));
    const graphNodeById = new Map(graph.nodes.map((node) => [node.id, node]));
    const includeOrganizations = options.includeOrganizations === true;
    const includeIntroducer = options.includeIntroducer === true;
    const includeCoOccurrence = options.includeCoOccurrence === true;

    // 构建邻接表（严格对齐当前筛选后 graph 边界）
    const neighbors = new Map<string, Set<string>>();
    for (const p of scopedPeople) {
        neighbors.set(p.docId, new Set<string>());
    }
    const edgePairs = new Set<string>();
    const isAllowedNode = (id: string): boolean =>
        peopleByDocId.has(id) || (includeOrganizations && graphNodeById.get(id)?.kind === "org");
    const addNeighbor = (first: string, second: string): void => {
        if (!first || !second || first === second) return;
        if (!isAllowedNode(first) || !isAllowedNode(second)) return;
        if (peopleByDocId.has(first) && (peopleByDocId.has(second) || graphNodeById.get(second)?.kind === "org")) {
            neighbors.get(first)!.add(second);
        }
        if (peopleByDocId.has(second) && (peopleByDocId.has(first) || graphNodeById.get(first)?.kind === "org")) {
            neighbors.get(second)!.add(first);
        }
        if (peopleByDocId.has(first) || peopleByDocId.has(second)) {
            edgePairs.add([first, second].sort().join("::"));
        }
    };

    const useExplicitGraph = graph.nodes.length > 0 || graph.edges.length > 0;
    if (!useExplicitGraph) {
        for (const p of scopedPeople) {
            for (const relItemId of p.relatedItemIds) {
                const targetDocId = itemToDoc.get(relItemId);
                if (targetDocId && targetDocId !== p.docId && peopleByDocId.has(targetDocId)) {
                    addNeighbor(p.docId, targetDocId);
                }
            }
        }
    }

    for (const edge of graph.edges) {
        const kind = edge.kind ?? "related";
        if (kind === "related") {
            if (peopleByDocId.has(edge.source) && peopleByDocId.has(edge.target)) {
                addNeighbor(edge.source, edge.target);
            }
            continue;
        }
        if (kind === "member" && includeOrganizations) {
            addNeighbor(edge.source, edge.target);
            continue;
        }
        if (kind === "introducer" && includeIntroducer) {
            if (peopleByDocId.has(edge.source) && peopleByDocId.has(edge.target)) {
                addNeighbor(edge.source, edge.target);
            }
            continue;
        }
        if (kind === "co_occurrence" && includeCoOccurrence) {
            if (peopleByDocId.has(edge.source) && peopleByDocId.has(edge.target)) {
                addNeighbor(edge.source, edge.target);
            }
        }
    }

    const hubItems: NetworkHubItem[] = [];
    let isolatedCount = 0;

    for (const person of scopedPeople) {
        const neighborIds = Array.from(neighbors.get(person.docId) ?? []);
        const degree = neighborIds.length;

        if (degree === 0) {
            isolatedCount += 1;
            continue;
        }

        const neighborPeople = neighborIds
            .map((id) => peopleByDocId.get(id))
            .filter((p): p is ContactSummary => Boolean(p));
        const neighborOrgs = neighborIds
            .map((id) => graphNodeById.get(id))
            .filter((node): node is NonNullable<ReturnType<typeof graphNodeById.get>> =>
                Boolean(node && node.kind === "org"));

        // 统计邻居覆盖的分组（排除空串）；可选纳入的组织节点以组织名作为圈层
        const groupSet = new Set<string>();
        if (person.group.trim()) groupSet.add(person.group.trim());
        for (const np of neighborPeople) {
            if (np.group.trim()) groupSet.add(np.group.trim());
        }
        for (const org of neighborOrgs) {
            if (org.label.trim()) groupSet.add(org.label.trim());
        }
        const bridgedGroups = Array.from(groupSet);

        // 统计邻居覆盖的城市
        const citySet = new Set<string>();
        const ownCity = extractNormalizedRegion(person).city;
        if (ownCity && ownCity !== "未知") citySet.add(ownCity);
        for (const np of neighborPeople) {
            const c = extractNormalizedRegion(np).city;
            if (c && c !== "未知") citySet.add(c);
        }
        const bridgedCities = Array.from(citySet);

        // 跨圈层判定：度数必须 >= 2，且自身 + 邻居覆盖至少 2 个不同分组
        const isBridge = degree >= 2 && bridgedGroups.length >= 2;
        // 桥梁得分：度数 * 覆盖圈层数 + 跨地域奖励分
        const bridgeScore = degree * bridgedGroups.length + (bridgedCities.length >= 2 ? 10 : 0);

        hubItems.push({
            docId: person.docId,
            person,
            degree,
            bridgedGroups,
            bridgedCities,
            isBridge,
            bridgeScore,
            connectedPersonDocIds: neighborPeople.map((np) => np.docId),
        });
    }

    // 1. 超级连接者（完整列表）：按度数降序，同度数按姓名排序
    const topHubs = [...hubItems].sort((a, b) => {
        if (b.degree !== a.degree) return b.degree - a.degree;
        return a.person.name.localeCompare(b.person.name, "zh-CN");
    });

    // 2. 跨界桥梁人（完整列表）：仅收纳 isBridge 为 true 的人选，按 bridgeScore 降序
    const bridgeConnectors = hubItems
        .filter((item) => item.isBridge)
        .sort((a, b) => {
            if (b.bridgeScore !== a.bridgeScore) return b.bridgeScore - a.bridgeScore;
            if (b.bridgedGroups.length !== a.bridgedGroups.length) {
                return b.bridgedGroups.length - a.bridgedGroups.length;
            }
            return a.person.name.localeCompare(b.person.name, "zh-CN");
        });

    // 3. 图密度计算
    const totalNodes = scopedPeople.length;
    const totalEdges = edgePairs.size;
    const maxEdges = (totalNodes * (totalNodes - 1)) / 2;
    const density = maxEdges > 0 ? Number((totalEdges / maxEdges).toFixed(4)) : 0;

    return {
        totalNodes,
        totalEdges,
        density,
        topHubs,
        bridgeConnectors,
        totalTopHubs: topHubs.length,
        totalBridgeConnectors: bridgeConnectors.length,
        isolatedCount,
    };
}
