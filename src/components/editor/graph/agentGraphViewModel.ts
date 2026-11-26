import type {
  MatrixAgentDocument,
  MatrixGroup,
  MatrixGroupChildRef,
  MatrixInputSpec,
  MatrixNeuronSpec,
  MatrixNode,
  MatrixOutputSpec,
  MatrixValidationIssue,
  WorldRegistry,
} from '../../../domain/brain';
import {
  collectMatrixDocumentIssues,
  isInputNode,
  isNeuronNode,
  isOutputNode,
} from '../../../domain/brain';
import type { Position } from '../../../domain/brain/shared';
import { getGraphLinkCapabilities, getGroupLinkCapabilities } from './graphLinkPolicy';
import type {
  GraphBreadcrumbItem,
  GraphTopologyIndexes,
  GraphViewLink,
  GraphViewModel,
  GraphViewNode,
  NodePositionDraftMap,
} from './graphViewTypes';
import {
  AGENT_GRAPH_CHILD_SCOPE_OFFSET,
  AGENT_GRAPH_EXPANDED_GROUP_MIN_SIZE,
  AGENT_GRAPH_EXPANDED_GROUP_PADDING,
  AGENT_GRAPH_GROUP_NODE_SIZE,
  AGENT_GRAPH_LEAF_NODE_SIZE,
  AGENT_GRAPH_ROOT_CONTAINER_TEST_ID,
} from './agentGraphViewConstants';

/** 矩阵非零格对应的叶子连接引用：编辑命令靠它把 linkId 还原成矩阵坐标。 */
export interface MatrixLeafLinkRef {
  id: string;
  kind: 'chem' | 'gap';
  /** chem：突触前节点；gap：矩阵序号较小的端点。 */
  sourceNodeId: string;
  /** chem：突触后节点；gap：矩阵序号较大的端点。 */
  targetNodeId: string;
  weight: number;
}

export interface AgentGraphViewNodeRecord {
  id: string;
  refNodeId: string;
  kind: 'neuron-group' | 'neuron' | 'signal';
  label: string;
  neuron?: MatrixNeuronSpec;
  container?: MatrixGroup;
  signal?: MatrixInputSpec | MatrixOutputSpec;
}

export interface AgentGraphViewIndexes extends GraphTopologyIndexes<AgentGraphViewNodeRecord> {
  structuralIssues: MatrixValidationIssue[];
  groupById: Map<string, MatrixGroup>;
  childRefsByGroupId: Map<string, MatrixGroupChildRef[]>;
  parentGroupIdByNodeId: Map<string, string>;
  leafLinkById: Map<string, MatrixLeafLinkRef>;
  inputNodeIds: string[];
  outputNodeIds: string[];
  rootNodeIds: string[];
  rootGroup: MatrixGroup | null;
}

export interface AgentGraphViewModel
  extends GraphViewModel<AgentGraphViewNodeRecord, MatrixGroup | { id: 'root'; children: AgentGraphViewNodeRecord[] }> {
  indexes: AgentGraphViewIndexes;
}

const ROOT_FALLBACK_LAYOUT: Record<string, Position> = {
  [AGENT_GRAPH_ROOT_CONTAINER_TEST_ID]: { x: 300, y: 200 },
};

type RootGroupView = { id: 'root'; children: AgentGraphViewNodeRecord[] };
type AggregateLinkView = {
  fromNodeId: string;
  toNodeId: string;
  leafLinkIds: string[];
  count: number;
  totalWeight: number;
  kinds: Array<'chem' | 'gap'>;
};

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const formatWeightDisplay = (weight: number | null): string =>
  weight == null ? 'unresolved-weight' : Number.isInteger(weight) ? `${weight}` : weight.toFixed(2);

export const createChemLeafLinkId = (sourceNodeId: string, targetNodeId: string): string =>
  `chem:${sourceNodeId}->${targetNodeId}`;

export const createGapLeafLinkId = (leftNodeId: string, rightNodeId: string): string =>
  `gap:${leftNodeId}|${rightNodeId}`;

/** 扫描两张矩阵的非零格（chem 含 i≠j 全部有向格，gap 取上三角对称对）得到叶子连接。 */
const collectLeafMatrixLinks = (document: MatrixAgentDocument): MatrixLeafLinkRef[] => {
  const size = document.nodes.length;
  const leafLinks: MatrixLeafLinkRef[] = [];
  const finite = (value: number | undefined): value is number => isFiniteNumber(value) && value !== 0;

  for (let i = 0; i < size; i += 1) {
    for (let j = 0; j < size; j += 1) {
      if (i === j) {
        continue;
      }
      const weight = document.chem[i]?.[j];
      if (finite(weight)) {
        leafLinks.push({
          id: createChemLeafLinkId(document.nodes[i].id, document.nodes[j].id),
          kind: 'chem',
          sourceNodeId: document.nodes[i].id,
          targetNodeId: document.nodes[j].id,
          weight,
        });
      }
    }
  }

  for (let i = 0; i < size; i += 1) {
    for (let j = i + 1; j < size; j += 1) {
      const weight = document.gap[i]?.[j];
      if (finite(weight)) {
        leafLinks.push({
          id: createGapLeafLinkId(document.nodes[i].id, document.nodes[j].id),
          kind: 'gap',
          sourceNodeId: document.nodes[i].id,
          targetNodeId: document.nodes[j].id,
          weight,
        });
      }
    }
  }

  return leafLinks;
};

const toViewPosition = (position: Position, scope: 'root' | 'child'): Position =>
  scope === 'child'
    ? {
        x: position.x + AGENT_GRAPH_CHILD_SCOPE_OFFSET.x,
        y: position.y + AGENT_GRAPH_CHILD_SCOPE_OFFSET.y,
      }
    : position;

const getNodeSize = (node: AgentGraphViewNodeRecord) =>
  node.kind === 'neuron' || node.kind === 'signal'
    ? { width: AGENT_GRAPH_LEAF_NODE_SIZE, height: AGENT_GRAPH_LEAF_NODE_SIZE }
    : { width: AGENT_GRAPH_GROUP_NODE_SIZE.width, height: AGENT_GRAPH_GROUP_NODE_SIZE.height };

const getStoredNodeSize = getNodeSize;

const isLeafNode = (node: AgentGraphViewNodeRecord) => node.kind === 'neuron' || node.kind === 'signal';

const isContainerNode = (node: AgentGraphViewNodeRecord) => node.kind === 'neuron-group';
const isExpandedChildViewNode = (node: GraphViewNode) => node.expansionParentId != null;

const getGroupChildRecords = (
  node: AgentGraphViewNodeRecord,
  indexes: AgentGraphViewIndexes
): AgentGraphViewNodeRecord[] => {
  const groupId = node.container?.id ?? node.refNodeId;
  return (indexes.childRefsByGroupId.get(groupId) ?? [])
    .map((childRef) => indexes.nodeById.get(childRef.nodeId))
    .filter((child): child is AgentGraphViewNodeRecord => child != null);
};

const getUnownedSignalRecords = (indexes: AgentGraphViewIndexes): AgentGraphViewNodeRecord[] =>
  [...indexes.inputNodeIds, ...indexes.outputNodeIds]
    .filter((nodeId) => !indexes.parentGroupIdByNodeId.has(nodeId))
    .map((nodeId) => indexes.nodeById.get(nodeId))
    .filter((node): node is AgentGraphViewNodeRecord => node != null);

const mergeDistinctNodeRecords = (...groups: AgentGraphViewNodeRecord[][]): AgentGraphViewNodeRecord[] => {
  const merged: AgentGraphViewNodeRecord[] = [];
  const seenIds = new Set<string>();
  for (const group of groups) {
    for (const node of group) {
      if (seenIds.has(node.id)) {
        continue;
      }
      seenIds.add(node.id);
      merged.push(node);
    }
  }
  return merged;
};

const isNodeExpanded = (document: MatrixAgentDocument, node: AgentGraphViewNodeRecord): boolean =>
  isContainerNode(node) && document.layout?.nodes[getLayoutNodeKey(node)]?.collapsed === false;

const getLayoutNodeKey = (node: AgentGraphViewNodeRecord) => {
  if (node.kind === 'neuron-group' && node.container) {
    return node.container.id;
  }

  return node.refNodeId;
};

const getNodeDirection = (node: AgentGraphViewNodeRecord): GraphViewNode['direction'] => {
  if (node.kind === 'signal' && node.signal) {
    return isInputNode(node.signal) ? 'input' : 'output';
  }

  return 'internal';
};

const createNodeDetail = (
  node: AgentGraphViewNodeRecord,
  childCount: number,
  runtimeInstalledLeafCount: number
): string => {
  if (node.kind === 'neuron-group') {
    return `${childCount} leaf nodes`;
  }

  if (node.kind === 'signal') {
    const direction = node.signal && isInputNode(node.signal) ? 'input' : 'output';
    return runtimeInstalledLeafCount > 0 ? `${direction} / installed` : `${direction} / canonical-only`;
  }

  return 'neuron';
};

const createSignalRecord = (node: MatrixInputSpec | MatrixOutputSpec): AgentGraphViewNodeRecord => ({
  id: node.id,
  refNodeId: node.id,
  kind: 'signal',
  label: node.label ?? node.id,
  signal: node,
});

const getDefaultStoredPosition = (node: AgentGraphViewNodeRecord, index: number, scope: 'root' | 'child'): Position => {
  if (scope === 'root' && ROOT_FALLBACK_LAYOUT[node.id]) {
    return ROOT_FALLBACK_LAYOUT[node.id];
  }

  if (isLeafNode(node)) {
    const column = index % 6;
    const row = Math.floor(index / 6);
    return {
      x: 96 + column * 110,
      y: 96 + row * 96,
    };
  }

  const column = index % 3;
  const row = Math.floor(index / 3);
  return {
    x: 48 + column * 250,
    y: 120 + row * 180,
  };
};

const getDefaultExpandedChildPosition = (node: AgentGraphViewNodeRecord, index: number): Position => {
  if (isLeafNode(node)) {
    const column = index % 5;
    const row = Math.floor(index / 5);
    return {
      x: AGENT_GRAPH_EXPANDED_GROUP_PADDING + column * 48,
      y: AGENT_GRAPH_EXPANDED_GROUP_PADDING + row * 44,
    };
  }

  const column = index % 2;
  const row = Math.floor(index / 2);
  return {
    x: AGENT_GRAPH_EXPANDED_GROUP_PADDING + column * 132,
    y: AGENT_GRAPH_EXPANDED_GROUP_PADDING + row * 112,
  };
};

const getExpandedChildOffset = (
  groupChildren: AgentGraphViewNodeRecord[],
  document: MatrixAgentDocument
): Position => {
  if (groupChildren.length === 0) {
    return { x: 0, y: 0 };
  }

  const minX = Math.min(
    ...groupChildren.map((child, index) => {
      const position =
        document.layout?.nodes[getLayoutNodeKey(child)]?.position ??
        getDefaultExpandedChildPosition(child, index);
      return position.x;
    })
  );
  const minY = Math.min(
    ...groupChildren.map((child, index) => {
      const position =
        document.layout?.nodes[getLayoutNodeKey(child)]?.position ??
        getDefaultExpandedChildPosition(child, index);
      return position.y;
    })
  );

  return {
    x: minX < AGENT_GRAPH_EXPANDED_GROUP_PADDING ? AGENT_GRAPH_EXPANDED_GROUP_PADDING - minX : 0,
    y: minY < AGENT_GRAPH_EXPANDED_GROUP_PADDING ? AGENT_GRAPH_EXPANDED_GROUP_PADDING - minY : 0,
  };
};

const getExpandedGroupSize = (
  groupChildren: AgentGraphViewNodeRecord[],
  document: MatrixAgentDocument
) => {
  if (groupChildren.length === 0) {
    return AGENT_GRAPH_EXPANDED_GROUP_MIN_SIZE;
  }

  const offset = getExpandedChildOffset(groupChildren, document);
  const maxRight = Math.max(
    ...groupChildren.map((child, index) => {
      const position =
        document.layout?.nodes[getLayoutNodeKey(child)]?.position ??
        getDefaultExpandedChildPosition(child, index);
      const size = getStoredNodeSize(child);
      return position.x + offset.x + size.width;
    })
  );
  const maxBottom = Math.max(
    ...groupChildren.map((child, index) => {
      const position =
        document.layout?.nodes[getLayoutNodeKey(child)]?.position ??
        getDefaultExpandedChildPosition(child, index);
      const size = getStoredNodeSize(child);
      return position.y + offset.y + size.height;
    })
  );

  return {
    width: Math.max(
      AGENT_GRAPH_EXPANDED_GROUP_MIN_SIZE.width,
      maxRight + AGENT_GRAPH_EXPANDED_GROUP_PADDING
    ),
    height: Math.max(
      AGENT_GRAPH_EXPANDED_GROUP_MIN_SIZE.height,
      maxBottom + AGENT_GRAPH_EXPANDED_GROUP_PADDING
    ),
  };
};

const getLayoutPosition = (
  document: MatrixAgentDocument,
  node: AgentGraphViewNodeRecord,
  index: number,
  scope: 'root' | 'child',
  draftNodePositions: NodePositionDraftMap
): Position => {
  const draftPosition = draftNodePositions[node.id] ?? draftNodePositions[node.refNodeId];
  if (draftPosition) {
    return toViewPosition(draftPosition, scope);
  }

  return toViewPosition(
    document.layout?.nodes[getLayoutNodeKey(node)]?.position ?? getDefaultStoredPosition(node, index, scope),
    scope
  );
};

const buildIndexes = (
  document: MatrixAgentDocument,
  structuralIssues: MatrixValidationIssue[]
): AgentGraphViewIndexes => {
  const pathById = new Map<string, string[]>();
  const nodeById = new Map<string, AgentGraphViewNodeRecord>();
  const groupById = new Map(document.groups.map((group) => [group.id, group]));
  const childRefsByGroupId = new Map<string, MatrixGroupChildRef[]>(
    document.groups.map((group) => [group.id, group.children])
  );
  const parentGroupIdByNodeId = new Map<string, string>();
  const leafLinkById = new Map<string, MatrixLeafLinkRef>(
    collectLeafMatrixLinks(document).map((leafLink) => [leafLink.id, leafLink])
  );
  const inputNodeIds: string[] = [];
  const outputNodeIds: string[] = [];

  for (const node of document.nodes) {
    if (isInputNode(node)) {
      inputNodeIds.push(node.id);
    } else if (isOutputNode(node)) {
      outputNodeIds.push(node.id);
    }
  }

  const rootGroup = groupById.get(document.rootGroupId) ?? null;
  const nodeRecordById = new Map(document.nodes.map((node) => [node.id, node]));

  const createRecordForNode = (node: MatrixNode): AgentGraphViewNodeRecord | null => {
    if (isNeuronNode(node)) {
      return {
        id: node.id,
        refNodeId: node.id,
        kind: 'neuron',
        label: node.label ?? node.id,
        neuron: node,
      };
    }
    if (isInputNode(node) || isOutputNode(node)) {
      return createSignalRecord(node);
    }
    return null;
  };

  const rootChildren: AgentGraphViewNodeRecord[] = [];

  if (rootGroup) {
    const rootGroupRecord: AgentGraphViewNodeRecord = {
      id: rootGroup.id,
      refNodeId: rootGroup.id,
      kind: 'neuron-group',
      label: rootGroup.label ?? rootGroup.id,
      container: rootGroup,
    };
    pathById.set(rootGroup.id, [rootGroup.id]);
    nodeById.set(rootGroup.id, rootGroupRecord);
    const rootGroupChildren = childRefsByGroupId.get(rootGroup.id) ?? [];
    for (const childRef of rootGroupChildren) {
      if (childRef.scope === 'neuron' || childRef.scope === 'signal') {
        const node = nodeRecordById.get(childRef.nodeId);
        const record = node ? createRecordForNode(node) : null;
        if (record) {
          rootChildren.push(record);
        }
        continue;
      }

      const childGroup = groupById.get(childRef.nodeId);
      if (!childGroup) {
        continue;
      }

      rootChildren.push({
        id: childGroup.id,
        refNodeId: childGroup.id,
        kind: 'neuron-group',
        label: childGroup.label ?? childGroup.id,
        container: childGroup,
      });
    }
  }

  for (const child of rootChildren) {
    pathById.set(child.id, [child.id]);
    if (child.refNodeId !== child.id) {
      pathById.set(child.refNodeId, [child.id]);
    }
    nodeById.set(child.id, child);
  }

  const visitGroup = (groupId: string, trail: string[]) => {
    const group = groupById.get(groupId);
    if (!group) {
      return;
    }

    for (const childRef of childRefsByGroupId.get(groupId) ?? []) {
      if (childRef.scope !== 'group') {
        const node = nodeRecordById.get(childRef.nodeId);
        const record = node ? createRecordForNode(node) : null;
        if (!record) {
          continue;
        }

        const nextTrail = [...trail, record.id];
        if (!pathById.has(record.id)) {
          pathById.set(record.id, nextTrail);
        }
        if (!nodeById.has(record.id)) {
          nodeById.set(record.id, record);
        }
        parentGroupIdByNodeId.set(record.id, groupId);
        continue;
      }

      const childGroup = groupById.get(childRef.nodeId);
      if (!childGroup) {
        continue;
      }

      const record: AgentGraphViewNodeRecord = {
        id: childGroup.id,
        refNodeId: childGroup.id,
        kind: 'neuron-group',
        label: childGroup.label ?? childGroup.id,
        container: childGroup,
      };
      const nextTrail = [...trail, childGroup.id];
      if (!pathById.has(childGroup.id)) {
        pathById.set(childGroup.id, nextTrail);
      }
      if (!nodeById.has(childGroup.id)) {
        nodeById.set(childGroup.id, record);
      }
      parentGroupIdByNodeId.set(childGroup.id, groupId);
      if (trail.includes(childGroup.id)) {
        continue;
      }
      visitGroup(childGroup.id, nextTrail);
    }
  };

  if (rootGroup) {
    visitGroup(rootGroup.id, []);
  }

  // 未被任何分组引用的信号节点仍显示在 root 层（与旧"游离 body 端点"语义一致）。
  for (const nodeId of [...inputNodeIds, ...outputNodeIds]) {
    if (nodeById.has(nodeId)) {
      continue;
    }
    const node = nodeRecordById.get(nodeId);
    const record = node && (isInputNode(node) || isOutputNode(node)) ? createSignalRecord(node) : null;
    if (!record) {
      continue;
    }
    if (!pathById.has(nodeId)) {
      pathById.set(nodeId, [nodeId]);
    }
    nodeById.set(nodeId, record);
  }

  return {
    pathById,
    nodeById,
    structuralIssues,
    groupById,
    childRefsByGroupId,
    parentGroupIdByNodeId,
    leafLinkById,
    inputNodeIds,
    outputNodeIds,
    rootNodeIds: rootChildren.map((child) => child.id),
    rootGroup,
  };
};

const collectLeafIds = (
  node: AgentGraphViewNodeRecord,
  indexes: AgentGraphViewIndexes
): Set<string> => {
  const leafIds = new Set<string>();
  const visitedNodeIds = new Set<string>();

  const visit = (candidate: AgentGraphViewNodeRecord) => {
    if (visitedNodeIds.has(candidate.id)) {
      return;
    }
    visitedNodeIds.add(candidate.id);

    if (isLeafNode(candidate)) {
      leafIds.add(candidate.refNodeId);
      return;
    }

    const group = candidate.container ?? indexes.groupById.get(candidate.refNodeId);
    if (!group) {
      return;
    }

    for (const childRef of indexes.childRefsByGroupId.get(group.id) ?? []) {
      const child = indexes.nodeById.get(childRef.nodeId);
      if (child) {
        visit(child);
      }
    }
  };

  visit(node);
  return leafIds;
};

const getScopeNodeIdForLeaf = (
  leafId: string,
  pathById: Map<string, string[]>,
  currentPath: string[],
  expandedGroupIds: Set<string>
): string | null => {
  const trail = pathById.get(leafId);
  if (!trail) {
    return null;
  }

  if (currentPath.length === 0) {
    return trail[0] ?? null;
  }

  const directChildIndex = currentPath.length;
  const parentPath = trail.slice(0, currentPath.length);
  if (parentPath.length !== currentPath.length || parentPath.some((id, index) => id !== currentPath[index])) {
    return null;
  }

  const directChildId = trail[directChildIndex] ?? null;
  if (!directChildId) {
    return null;
  }

  if (!expandedGroupIds.has(directChildId)) {
    return directChildId;
  }

  return trail[directChildIndex + 1] ?? directChildId;
};

const collectAggregateLinks = (
  leafLinks: MatrixLeafLinkRef[],
  pathById: Map<string, string[]>,
  currentPath: string[],
  expandedGroupIds: Set<string>
): AggregateLinkView[] => {
  const aggregateMap = new Map<string, AggregateLinkView>();

  for (const leafLink of leafLinks) {
    const fromNodeId = getScopeNodeIdForLeaf(leafLink.sourceNodeId, pathById, currentPath, expandedGroupIds);
    const toNodeId = getScopeNodeIdForLeaf(leafLink.targetNodeId, pathById, currentPath, expandedGroupIds);
    if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) {
      continue;
    }

    const key = `${fromNodeId}->${toNodeId}`;
    const current = aggregateMap.get(key);
    if (current) {
      current.leafLinkIds.push(leafLink.id);
      current.count += 1;
      current.totalWeight += leafLink.weight;
      if (!current.kinds.includes(leafLink.kind)) {
        current.kinds.push(leafLink.kind);
      }
      continue;
    }

    aggregateMap.set(key, {
      fromNodeId,
      toNodeId,
      leafLinkIds: [leafLink.id],
      count: 1,
      totalWeight: leafLink.weight,
      kinds: [leafLink.kind],
    });
  }

  return [...aggregateMap.values()];
};

const getCurrentChildren = (
  indexes: AgentGraphViewIndexes,
  navigationPath: string[],
  rootGroupId: string
): {
  currentGroup: RootGroupView | MatrixGroup;
  currentChildren: AgentGraphViewNodeRecord[];
  currentContainerKind: 'root' | 'neuron-group';
} => {
  const rootGroup = indexes.groupById.get(rootGroupId) ?? null;
  // 单层 root 画布语义：空路径与仅含 root 组的路径都落在同一扁平层
  // （root 组直属子节点 + 未被分组引用的信号节点），进入 root 组不是独立 scope。
  if (navigationPath.length === 0 || (navigationPath.length === 1 && navigationPath[0] === rootGroupId)) {
    const currentChildren = mergeDistinctNodeRecords(
      indexes.rootNodeIds
        .map((nodeId) => indexes.nodeById.get(nodeId))
        .filter((node): node is AgentGraphViewNodeRecord => node != null),
      getUnownedSignalRecords(indexes)
    );
    if (rootGroup) {
      return {
        currentGroup: rootGroup,
        currentChildren,
        currentContainerKind: 'neuron-group',
      };
    }
    return {
      currentGroup: { id: 'root', children: currentChildren },
      currentChildren,
      currentContainerKind: 'root',
    };
  }

  const currentNodeId = navigationPath[navigationPath.length - 1]!;
  const currentNode = indexes.nodeById.get(currentNodeId);
  if (!currentNode) {
    const fallbackChildren = mergeDistinctNodeRecords(
      indexes.rootNodeIds
        .map((nodeId) => indexes.nodeById.get(nodeId))
        .filter((node): node is AgentGraphViewNodeRecord => node != null),
      getUnownedSignalRecords(indexes)
    );
    return {
      currentGroup: { id: 'root', children: fallbackChildren },
      currentChildren: fallbackChildren,
      currentContainerKind: 'root',
    };
  }

  const group = currentNode.container ?? indexes.groupById.get(currentNode.refNodeId);
  if (!group) {
    const fallbackChildren = mergeDistinctNodeRecords(
      indexes.rootNodeIds
        .map((nodeId) => indexes.nodeById.get(nodeId))
        .filter((node): node is AgentGraphViewNodeRecord => node != null),
      getUnownedSignalRecords(indexes)
    );
    return {
      currentGroup: { id: 'root', children: fallbackChildren },
      currentChildren: fallbackChildren,
      currentContainerKind: 'root',
    };
  }

  const currentChildren = (indexes.childRefsByGroupId.get(group.id) ?? [])
    .map((childRef) => indexes.nodeById.get(childRef.nodeId))
    .filter((node): node is AgentGraphViewNodeRecord => node != null);

  return {
    currentGroup: group,
    currentChildren,
    currentContainerKind: 'neuron-group',
  };
};

export const buildAgentGraphViewModel = ({
  document,
  navigationPath,
  draftNodePositions,
  installedSummary: _installedSummary,
  worldRegistry,
}: {
  document: MatrixAgentDocument;
  navigationPath: string[];
  draftNodePositions: NodePositionDraftMap;
  installedSummary?: unknown;
  worldRegistry: WorldRegistry;
}): AgentGraphViewModel => {
  const structuralIssues = collectMatrixDocumentIssues(document);
  const indexes = buildIndexes(document, structuralIssues);
  // 单层 root 画布语义：仅含 root 组的路径折叠成 root scope（进入 root 组是视图上的 no-op）。
  const normalizedNavigationPath =
    navigationPath.length === 1 && navigationPath[0] === document.rootGroupId ? [] : navigationPath;
  const installedInputNodeIds = new Set(
    document.nodes
      .filter((node): node is MatrixInputSpec => isInputNode(node))
      .filter((node) => worldRegistry.resolveInputBinding(node.source) != null)
      .map((node) => node.id)
  );
  const installedOutputNodeIds = new Set(
    document.nodes
      .filter((node): node is MatrixOutputSpec => isOutputNode(node))
      .filter((node) => worldRegistry.resolveOutputBinding(node.target) != null)
      .map((node) => node.id)
  );
  const { currentGroup, currentChildren, currentContainerKind } = getCurrentChildren(
    indexes,
    navigationPath,
    document.rootGroupId
  );
  const currentScope = normalizedNavigationPath.length === 0 ? 'root' : 'child';
  const scopeKey = normalizedNavigationPath.length === 0 ? 'root' : normalizedNavigationPath.join('/');
  const breadcrumbs: GraphBreadcrumbItem[] = [{ id: 'root', label: 'root' }];

  for (const nodeId of normalizedNavigationPath) {
    const node = indexes.nodeById.get(nodeId);
    if (!node) {
      continue;
    }
    breadcrumbs.push({ id: node.refNodeId, label: node.label });
  }

  const nodes: GraphViewNode[] = [];
  const currentPath = normalizedNavigationPath;
  const containerLeafIds = new Set<string>();
  for (const child of currentChildren) {
    for (const leafId of collectLeafIds(child, indexes)) {
      containerLeafIds.add(leafId);
    }
  }
  const containerLeafLinks = [...indexes.leafLinkById.values()].filter(
    (leafLink) => containerLeafIds.has(leafLink.sourceNodeId) && containerLeafIds.has(leafLink.targetNodeId)
  );
  const expandedGroupIds = new Set(
    currentChildren
      .filter((node) => isNodeExpanded(document, node))
      .map((node) => node.id)
  );
  const aggregateLinks = collectAggregateLinks(
    containerLeafLinks,
    indexes.pathById,
    currentPath,
    expandedGroupIds
  );

  for (const [index, node] of currentChildren.entries()) {
    const position = getLayoutPosition(document, node, index, currentScope, draftNodePositions);
    const expanded = isNodeExpanded(document, node);
    const groupChildren = getGroupChildRecords(node, indexes);
    const size = expanded ? getExpandedGroupSize(groupChildren, document) : getNodeSize(node);
    const childCount = groupChildren.length;
    const runtimeInstalledLeafCount =
      node.kind === 'signal' && node.signal
        ? isInputNode(node.signal)
          ? (installedInputNodeIds.has(node.refNodeId) ? 1 : 0)
          : (installedOutputNodeIds.has(node.refNodeId) ? 1 : 0)
        : node.kind === 'neuron'
          ? 1
          : 0;
    const direction = getNodeDirection(node);
    const leaf = isLeafNode(node);
    // 折叠的本地分组（簇）参与组间全连接拖线；根容器与展开组不参与。
    const isClusterLinkableGroup =
      !leaf &&
      isContainerNode(node) &&
      !expanded &&
      node.refNodeId !== document.rootGroupId;
    const capabilities = isClusterLinkableGroup
      ? getGroupLinkCapabilities(
          {
            refNodeId: node.id,
            kind: node.kind,
            leaf,
            proxy: false,
            local: true,
            previewOnly: false,
            direction,
          },
          currentScope
        )
      : getGraphLinkCapabilities(
          {
            refNodeId: node.id,
            kind: node.kind,
            leaf,
            proxy: false,
            local: true,
            previewOnly: false,
            direction,
          },
          currentScope
        );
    const clusterKind = isContainerNode(node)
      ? document.layout?.nodes[node.id]?.cluster?.kind ?? null
      : null;

    nodes.push({
      id: node.id,
      viewId: node.id,
      refNodeId: node.refNodeId,
      rootContainer: node.refNodeId === document.rootGroupId,
      label: node.label,
      kind: node.kind,
      x: position.x,
      y: position.y,
      width: size.width,
      height: size.height,
      parentId: normalizedNavigationPath.at(-1) ?? null,
      detail: createNodeDetail(node, childCount, runtimeInstalledLeafCount),
      editable: leaf,
      navigable: isContainerNode(node),
      leaf,
      proxy: false,
      movable: true,
      local: true,
      previewOnly: false,
      direction,
      connectableSource: capabilities.canSource,
      connectableTarget: capabilities.canTarget,
      expanded,
      expansionParentId: null,
      expansionOffsetX: 0,
      expansionOffsetY: 0,
      runtimeInstalled: runtimeInstalledLeafCount > 0,
      runtimeInstalledLeafCount,
      clusterKind,
    });

    if (!expanded || !isContainerNode(node)) {
      continue;
    }

    const childOffset = getExpandedChildOffset(groupChildren, document);

    for (const [childIndex, child] of groupChildren.entries()) {
      const childLayoutPosition = document.layout?.nodes[getLayoutNodeKey(child)]?.position;
      const childPosition = childLayoutPosition ?? getDefaultExpandedChildPosition(child, childIndex);
      const childSize = getStoredNodeSize(child);
      const childDirection = getNodeDirection(child);
      const childLeaf = isLeafNode(child);
      const childCapabilities = getGraphLinkCapabilities(
        {
          refNodeId: child.id,
          kind: child.kind,
          leaf: childLeaf,
          proxy: false,
          local: true,
          previewOnly: false,
          direction: childDirection,
        },
        currentScope
      );

      nodes.push({
        id: child.id,
        viewId: `${node.id}::${child.id}`,
        refNodeId: child.refNodeId,
        rootContainer: false,
        label: child.label,
        kind: child.kind,
        x: position.x + childPosition.x + childOffset.x,
        y: position.y + childPosition.y + childOffset.y,
        width: childSize.width,
        height: childSize.height,
        parentId: node.id,
        detail: createNodeDetail(child, 0, 0),
        editable: childLeaf,
        navigable: isContainerNode(child),
        leaf: childLeaf,
        proxy: false,
        movable: currentScope === 'root',
        local: true,
        previewOnly: false,
        direction: childDirection,
        connectableSource: childCapabilities.canSource,
        connectableTarget: childCapabilities.canTarget,
        expanded: false,
        expansionParentId: node.id,
        expansionOffsetX: AGENT_GRAPH_EXPANDED_GROUP_PADDING,
        expansionOffsetY: AGENT_GRAPH_EXPANDED_GROUP_PADDING,
        runtimeInstalled: false,
        runtimeInstalledLeafCount: 0,
        clusterKind: null,
      });
    }
  }

  const viewNodeByViewId = new Map<string, GraphViewNode>();
  const renderNodeByRefId = new Map<string, GraphViewNode>();
  for (const node of nodes) {
    viewNodeByViewId.set(node.viewId, node);
    const existingRenderNode = renderNodeByRefId.get(node.refNodeId);
    if (!existingRenderNode || (isExpandedChildViewNode(node) && !isExpandedChildViewNode(existingRenderNode))) {
      renderNodeByRefId.set(node.refNodeId, node);
    }
  }
  const localLeafIds = new Set(nodes.filter((node) => node.local && node.leaf && !node.proxy).map((node) => node.refNodeId));
  const nodeIdsInView = new Set(nodes.map((node) => node.id));
  const links: GraphViewLink[] = aggregateLinks
    .filter((link) => nodeIdsInView.has(link.fromNodeId) && nodeIdsInView.has(link.toNodeId))
    .map((link) => {
      const fromViewNode = renderNodeByRefId.get(link.fromNodeId);
      const toViewNode = renderNodeByRefId.get(link.toNodeId);
      const isDirectLeafLink = link.count === 1 && Boolean(fromViewNode?.leaf && toViewNode?.leaf);

      if (isDirectLeafLink) {
        const leafLinkId = link.leafLinkIds[0]!;
        return {
          id: leafLinkId,
          fromNodeId: fromViewNode?.viewId ?? link.fromNodeId,
          toNodeId: toViewNode?.viewId ?? link.toNodeId,
          fromRefNodeId: link.fromNodeId,
          toRefNodeId: link.toNodeId,
          weight: link.totalWeight,
          weightDisplay: formatWeightDisplay(link.totalWeight),
          count: 1,
          aggregate: false,
          leafLinkIds: [leafLinkId],
          inspectable: true,
          editable: true,
          kind: link.kinds[0] ?? 'chem',
        };
      }

      const kind: GraphViewLink['kind'] =
        link.kinds.length === 1 ? link.kinds[0] ?? 'chem' : 'mixed';

      return {
        id: `aggregate:${link.fromNodeId}:${link.toNodeId}`,
        fromNodeId: link.fromNodeId,
        toNodeId: link.toNodeId,
        fromRefNodeId: renderNodeByRefId.get(link.fromNodeId)?.refNodeId ?? link.fromNodeId,
        toRefNodeId: renderNodeByRefId.get(link.toNodeId)?.refNodeId ?? link.toNodeId,
        weight: link.totalWeight,
        weightDisplay: formatWeightDisplay(link.totalWeight),
        count: link.count,
        aggregate: true,
        leafLinkIds: [...link.leafLinkIds],
        inspectable: true,
        editable: true,
        kind,
      };
    });

  return {
    indexes,
    breadcrumbs,
    currentContainer: currentGroup,
    currentChildren,
    currentScope,
    currentContainerKind,
    scopeKey,
    localLeafIds,
    nodes,
    viewNodeByViewId,
    links,
  };
};
