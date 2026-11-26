import { useCallback } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type {
  MatrixAgentDocument,
  MatrixGroup,
  MatrixNeuronSpec,
  NeuronClusterKind,
} from '../../domain/brain';
import {
  appendMatrixNode,
  appendNeuronCluster,
  collectMatrixDocumentIssues,
  connectNeuronClustersFully,
  removeMatrixNodes,
  withChemEntry,
  withGapPair,
} from '../../domain/brain';
import type { Position } from '../../domain/brain/shared';
import {
  AGENT_GRAPH_CHILD_SCOPE_OFFSET,
  AGENT_GRAPH_EXPANDED_GROUP_PADDING,
  AGENT_GRAPH_LEAF_NODE_SIZE,
} from '../editor/graph/agentGraphViewConstants';
import {
  type AgentGraphEditingResult,
  tryReparentDocumentNode,
  tryAggregateDocumentNodesIntoGroup,
  tryCreateNeuronAndConnectInGroup,
  tryUngroupDocumentGroup,
} from '../editor/graph/agentGraphEditing';
import {
  createChemLeafLinkId,
  type MatrixLeafLinkRef,
} from '../editor/graph/agentGraphViewModel';
import {
  GRAPH_LAYOUT_ONLY_CHANGE,
  GRAPH_SEMANTIC_CHANGE,
} from './graphDocumentChangePolicy';
import { useGraphEntityDetailCommands } from './useGraphEntityDetailCommands';
import type { GraphViewLink, GraphViewNode } from '../editor/graph/graphViewTypes';
import type { AgentGraphViewIndexes, AgentGraphViewNodeRecord } from '../editor/graph/agentGraphViewModel';
import { canGraphNodesConnect } from '../editor/graph/graphLinkPolicy';
import type {
  DetailModalData,
  GraphDocumentChangeOptions,
  GraphNodePositionUpdate,
  GraphPoint,
  GraphSelectionState,
} from './useSNNTopologyState';

type NodePositionDraftMap = Record<string, Position>;

const DEFAULT_NEURON_PARAMS = {
  a: 0.02,
  b: 0.2,
  c: -65,
  d: 8,
  threshold: 30,
} as const;
/** 新连线默认权重，与旧连接 override 默认一致。 */
const DEFAULT_LINK_WEIGHT = 0.8;
/** 组间（簇间）拖线全连接的默认权重：E 源兴奋、I 源抑制。 */
const DEFAULT_CLUSTER_LINK_WEIGHT_E = 0.75;
const DEFAULT_CLUSTER_LINK_WEIGHT_I = -0.4;
const DEFAULT_OUTPUT_DECAY_PER_SECOND = 4;
const uniqueIds = (ids: string[]) => Array.from(new Set(ids));

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const getNextNumericId = (ids: Iterable<string>, prefix: string) => {
  const pattern = new RegExp(`^${escapeRegex(prefix)}(\\d+)$`);
  let maxId = 0;

  for (const id of ids) {
    const match = id.match(pattern);
    if (!match) {
      continue;
    }

    maxId = Math.max(maxId, Number.parseInt(match[1], 10));
  }

  return maxId + 1;
};

const getAllDocumentNodeIds = (document: MatrixAgentDocument) => [
  ...document.nodes.map((node) => node.id),
  ...document.groups.map((group) => group.id),
];

const getSignalNodeIds = (document: MatrixAgentDocument) =>
  document.nodes.filter((node) => node.kind !== 'neuron').map((node) => node.id);

const isAcceptedGraphEdit = (result: AgentGraphEditingResult): result is Extract<AgentGraphEditingResult, { ok: true }> =>
  result.ok;

const isCurrentDocumentStructurallyEditable = (document: MatrixAgentDocument) =>
  collectMatrixDocumentIssues(document).length === 0;

const toRoundedPosition = ({ x, y }: GraphPoint): Position => ({
  x: Math.round(x),
  y: Math.round(y),
});

type DocumentLeafNodeRecord = AgentGraphViewNodeRecord & { kind: 'neuron' | 'signal' };

const isDocumentLeafNodeRecord = (node: AgentGraphViewNodeRecord | null | undefined): node is DocumentLeafNodeRecord =>
  node?.kind === 'neuron' || node?.kind === 'signal';

const toStoredPosition = (position: GraphPoint, scope: 'root' | 'child'): Position => {
  if (scope === 'child') {
    return toRoundedPosition({
      x: position.x - AGENT_GRAPH_CHILD_SCOPE_OFFSET.x,
      y: position.y - AGENT_GRAPH_CHILD_SCOPE_OFFSET.y,
    });
  }

  return toRoundedPosition(position);
};

const clampPositionInsideExpandedParent = (position: GraphPoint, viewNode: GraphViewNode, parentNode: GraphViewNode): GraphPoint => ({
  x: Math.round(
    Math.min(
      Math.max(position.x, parentNode.x + AGENT_GRAPH_EXPANDED_GROUP_PADDING),
      parentNode.x + parentNode.width - AGENT_GRAPH_EXPANDED_GROUP_PADDING - viewNode.width
    )
  ),
  y: Math.round(
    Math.min(
      Math.max(position.y, parentNode.y + AGENT_GRAPH_EXPANDED_GROUP_PADDING),
      parentNode.y + parentNode.height - AGENT_GRAPH_EXPANDED_GROUP_PADDING - viewNode.height
    )
  ),
});

const toStoredPositionForViewNode = (
  position: GraphPoint,
  viewNode: GraphViewNode,
  viewNodeByViewId: Map<string, GraphViewNode>,
  scope: 'root' | 'child'
): Position => {
  if (viewNode.expansionParentId) {
    const parentNode = viewNodeByViewId.get(viewNode.expansionParentId);
    if (parentNode) {
      const clampedPosition = clampPositionInsideExpandedParent(position, viewNode, parentNode);
      return toRoundedPosition({
        x: clampedPosition.x - parentNode.x - viewNode.expansionOffsetX,
        y: clampedPosition.y - parentNode.y - viewNode.expansionOffsetY,
      });
    }
  }

  return toStoredPosition(position, scope);
};

const toStoredPositionForScope = (position: GraphPoint, scope: 'root' | 'child'): Position =>
  toStoredPosition(position, scope);

const updateDocumentLayoutNodeState = (
  document: MatrixAgentDocument,
  layoutNodeId: string,
  updater: (current: NonNullable<MatrixAgentDocument['layout']>['nodes'][string]) => NonNullable<MatrixAgentDocument['layout']>['nodes'][string]
): MatrixAgentDocument => ({
  ...document,
  layout: {
    ...(document.layout ?? {}),
    nodes: {
      ...(document.layout?.nodes ?? {}),
      [layoutNodeId]: updater(document.layout?.nodes[layoutNodeId] ?? {}),
    },
  },
});

const appendChildToGroup = (
  document: MatrixAgentDocument,
  groupId: string,
  child: MatrixGroup['children'][number]
): MatrixAgentDocument => ({
  ...document,
  groups: document.groups.map((group) =>
    group.id === groupId
      ? group.children.some((candidate) => candidate.nodeId === child.nodeId)
        ? group
        : { ...group, children: [...group.children, child] }
      : group
  ),
});

const resolveCurrentDocumentGroupId = (document: MatrixAgentDocument, navigationPath: string[]): string | null => {
  if (navigationPath.length === 0) {
    return document.rootGroupId;
  }

  const currentNodeId = navigationPath[navigationPath.length - 1]!;
  return document.groups.some((group) => group.id === currentNodeId) ? currentNodeId : null;
};

const isBrainCanvasEditableScope = (currentContainerKind: 'root' | 'neuron-group') =>
  currentContainerKind === 'root' || currentContainerKind === 'neuron-group';

/** 选中分组连同其嵌套子分组的闭包。 */
const collectRemovableGroupIds = (
  groupById: Map<string, MatrixGroup>,
  initialGroupIds: string[]
): Set<string> => {
  const removableGroupIds = new Set<string>();
  const visit = (groupId: string) => {
    if (removableGroupIds.has(groupId)) {
      return;
    }

    removableGroupIds.add(groupId);
    const group = groupById.get(groupId);
    if (!group) {
      return;
    }

    for (const child of group.children) {
      if (child.scope === 'group') {
        visit(child.nodeId);
      }
    }
  };

  initialGroupIds.forEach(visit);
  return removableGroupIds;
};

const collectSelectedGroupIds = (selectedNodes: AgentGraphViewNodeRecord[]): string[] =>
  selectedNodes
    .filter((node) => node.kind === 'neuron-group')
    .map((node) => node.refNodeId);

const collectNodeIdsUnderGroups = (
  groupById: Map<string, MatrixGroup>,
  groupIds: Set<string>
): Set<string> => {
  const nodeIds = new Set<string>();
  for (const groupId of groupIds) {
    const group = groupById.get(groupId);
    if (!group) {
      continue;
    }

    for (const child of group.children) {
      if (child.scope !== 'group') {
        nodeIds.add(child.nodeId);
      }
    }
  }
  return nodeIds;
};

/** 由叶子连接引用直接清零对应矩阵格（chem 单格，gap 对称对）。 */
const removeLeafLinkFromDocument = (
  document: MatrixAgentDocument,
  leafLink: MatrixLeafLinkRef
): MatrixAgentDocument => {
  const sourceIndex = document.nodes.findIndex((node) => node.id === leafLink.sourceNodeId);
  const targetIndex = document.nodes.findIndex((node) => node.id === leafLink.targetNodeId);
  if (sourceIndex < 0 || targetIndex < 0) {
    return document;
  }

  return leafLink.kind === 'gap'
    ? withGapPair(document, sourceIndex, targetIndex, 0)
    : withChemEntry(document, sourceIndex, targetIndex, 0);
};

interface GraphEditorCommandDependencies {
  setDocument: (
    updater: (current: MatrixAgentDocument) => MatrixAgentDocument,
    options?: GraphDocumentChangeOptions
  ) => void;
  currentScope: 'root' | 'child';
  currentContainerKind: 'root' | 'neuron-group';
  currentChildren: AgentGraphViewNodeRecord[];
  navigationPath: string[];
  indexes: AgentGraphViewIndexes;
  localLeafIds: Set<string>;
  viewNodeByViewId: Map<string, GraphViewNode>;
  selectionState: GraphSelectionState;
  draftNodePositions: NodePositionDraftMap;
  links: GraphViewLink[];
  setDraftNodePositions: Dispatch<SetStateAction<NodePositionDraftMap>>;
  sessionEffects: {
    clearSelection: () => void;
    scheduleFocusNode: (nodeId: string | null) => void;
    scheduleFocusLink: (linkId: string | null) => void;
    clearSelectionRect: () => void;
    clearDraftNodePositions: () => void;
    closeDetailModal: () => void;
    dismissDetailModalIf: (predicate: (detail: DetailModalData) => boolean) => void;
  };
}

const resolveViewNode = (viewNodeByViewId: Map<string, GraphViewNode>, nodeId: string): GraphViewNode | null =>
  viewNodeByViewId.get(nodeId) ?? null;

export const useGraphEditorCommands = ({
  setDocument,
  currentScope,
  currentContainerKind,
  currentChildren,
  navigationPath,
  indexes,
  localLeafIds,
  viewNodeByViewId,
  selectionState,
  draftNodePositions,
  links,
  setDraftNodePositions,
  sessionEffects,
}: GraphEditorCommandDependencies) => {
  const graphStructureEditable = indexes.structuralIssues.length === 0;
  const { updateNodeLabelAndParams, updateLinkWeight, updateAggregateLinks } = useGraphEntityDetailCommands({
    graphStructureEditable,
    setDocument,
    resolveLeafLink: (linkId) => indexes.leafLinkById.get(linkId) ?? null,
  });
  const commitDocumentChange = useCallback(
    (updater: (current: MatrixAgentDocument) => MatrixAgentDocument, options: GraphDocumentChangeOptions) => {
      let committed = false;
      setDocument((current) => {
        if (!isCurrentDocumentStructurallyEditable(current)) {
          return current;
        }

        const next = updater(current);
        if (next === current) {
          return current;
        }

        committed = true;
        return next;
      }, options);
      return committed;
    },
    [setDocument]
  );
  const resetInteractionTransients = useCallback(
    ({ clearSelection = false, closeDetailModal = false }: { clearSelection?: boolean; closeDetailModal?: boolean } = {}) => {
      if (clearSelection) {
        sessionEffects.clearSelection();
      }
      if (closeDetailModal) {
        sessionEffects.closeDetailModal();
      }
      sessionEffects.clearSelectionRect();
      sessionEffects.clearDraftNodePositions();
    },
    [
      sessionEffects.clearDraftNodePositions,
      sessionEffects.clearSelection,
      sessionEffects.clearSelectionRect,
      sessionEffects.closeDetailModal,
    ]
  );
  const resolveStoredPositionForNodeUpdate = useCallback(
    (update: GraphNodePositionUpdate): [string, Position] | null => {
      const viewNode = viewNodeByViewId.get(update.nodeId);
      if (!viewNode || viewNode.proxy) {
        return null;
      }

      return [
        viewNode.refNodeId,
        toStoredPositionForViewNode(update, viewNode, viewNodeByViewId, currentScope),
      ];
    },
    [currentScope, viewNodeByViewId]
  );

  const connectSourceNodesToTarget = useCallback(
    (sourceNodeIds: string[], targetNodeId: string) => {
      if (!graphStructureEditable) {
        return;
      }

      const targetViewNode = viewNodeByViewId.get(targetNodeId);
      if (!targetViewNode) {
        return;
      }

      // 组间（簇间）拖线：目标与全部源都是可连分组时，物化为成员闭包全连接。
      const uniqueSourceNodeIds = uniqueIds(sourceNodeIds);
      if (targetViewNode.kind === 'neuron-group' && targetViewNode.connectableTarget) {
        const sourceGroupNodes = uniqueSourceNodeIds
          .map((sourceNodeId) => viewNodeByViewId.get(sourceNodeId))
          .filter((sourceViewNode): sourceViewNode is GraphViewNode =>
            Boolean(
              sourceViewNode &&
              sourceViewNode.kind === 'neuron-group' &&
              sourceViewNode.connectableSource &&
              sourceViewNode.refNodeId !== targetViewNode.refNodeId
            )
          );
        if (sourceGroupNodes.length !== uniqueSourceNodeIds.length) {
          return;
        }

        commitDocumentChange((current) => {
          let next = current;
          for (const sourceViewNode of sourceGroupNodes) {
            const result = connectNeuronClustersFully(next, {
              sourceGroupId: sourceViewNode.refNodeId,
              targetGroupId: targetViewNode.refNodeId,
              weight:
                sourceViewNode.clusterKind === 'I'
                  ? DEFAULT_CLUSTER_LINK_WEIGHT_I
                  : DEFAULT_CLUSTER_LINK_WEIGHT_E,
            });
            if (!result.ok) {
              return next === current ? current : next;
            }
            next = result.document;
          }
          return next;
        }, GRAPH_SEMANTIC_CHANGE);
        return;
      }

      const targetNode = indexes.nodeById.get(targetViewNode.refNodeId);
      if (!isDocumentLeafNodeRecord(targetNode)) {
        return;
      }

      const resolvedLinkIds: string[] = [];
      const pendingLinks: Array<{ sourceId: string; targetId: string }> = [];

      for (const sourceNodeId of uniqueSourceNodeIds) {
        const sourceViewNode = viewNodeByViewId.get(sourceNodeId);
        if (!sourceViewNode) {
          continue;
        }

        const sourceNode = indexes.nodeById.get(sourceViewNode.refNodeId);
        if (!isDocumentLeafNodeRecord(sourceNode)) {
          continue;
        }

        if (
          !canGraphNodesConnect({
            sourceNode: sourceViewNode,
            targetNode: targetViewNode,
            currentScope,
            localLeafIds,
          })
        ) {
          continue;
        }

        // 输入信号是源、输出信号是汇；输入→输出直连在矩阵里非法，直接跳过。
        if (sourceNode.signal && targetNode.signal) {
          continue;
        }

        const linkId = createChemLeafLinkId(sourceNode.refNodeId, targetNode.refNodeId);
        if (indexes.leafLinkById.has(linkId)) {
          resolvedLinkIds.push(linkId);
          continue;
        }

        resolvedLinkIds.push(linkId);
        pendingLinks.push({ sourceId: sourceNode.refNodeId, targetId: targetNode.refNodeId });
      }

      if (pendingLinks.length === 0) {
        if (resolvedLinkIds.length > 0) {
          sessionEffects.scheduleFocusLink(resolvedLinkIds.at(-1) ?? null);
        }
        return;
      }

      const committed = commitDocumentChange((current) => {
        let next = current;
        for (const { sourceId, targetId } of pendingLinks) {
          const sourceIndex = next.nodes.findIndex((node) => node.id === sourceId);
          const targetIndex = next.nodes.findIndex((node) => node.id === targetId);
          if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) {
            continue;
          }

          next = withChemEntry(next, sourceIndex, targetIndex, DEFAULT_LINK_WEIGHT);
        }
        return next;
      }, GRAPH_SEMANTIC_CHANGE);

      if (!committed) {
        return;
      }

      sessionEffects.scheduleFocusLink(resolvedLinkIds.at(-1) ?? null);
    },
    [
      commitDocumentChange,
      currentScope,
      graphStructureEditable,
      indexes.leafLinkById,
      indexes.nodeById,
      localLeafIds,
      sessionEffects.scheduleFocusLink,
      viewNodeByViewId,
    ]
  );

  const updateNodePositionsInDraft = useCallback(
    (updates: GraphNodePositionUpdate[]) => {
      if (updates.length === 0) {
        return;
      }

      setDraftNodePositions((currentDrafts) => {
        if (!graphStructureEditable) {
          return Object.keys(currentDrafts).length === 0 ? currentDrafts : {};
        }

        const nextDrafts = { ...currentDrafts };
        for (const update of updates) {
          const resolvedPosition = resolveStoredPositionForNodeUpdate(update);
          if (!resolvedPosition) {
            continue;
          }

          const [refNodeId, storedPosition] = resolvedPosition;
          nextDrafts[refNodeId] = storedPosition;
        }
        return nextDrafts;
      });
    },
    [graphStructureEditable, resolveStoredPositionForNodeUpdate, setDraftNodePositions]
  );

  const commitNodeDraftPositions = useCallback(
    (positions?: NodePositionDraftMap) => {
      if (!graphStructureEditable) {
        return;
      }

      const positionsToCommit = positions ?? draftNodePositions;
      if (Object.keys(positionsToCommit).length === 0) {
        return;
      }

      const committed = commitDocumentChange((current) => {
        let next = current;
        for (const [nodeId, position] of Object.entries(positionsToCommit)) {
          next = updateDocumentLayoutNodeState(next, nodeId, (layoutNode) => ({
            ...layoutNode,
            position,
          }));
        }
        return next;
      }, GRAPH_LAYOUT_ONLY_CHANGE);

      if (!committed) {
        return;
      }

      setDraftNodePositions({});
    },
    [commitDocumentChange, draftNodePositions, graphStructureEditable, setDraftNodePositions]
  );

  const discardNodeDraftPositions = useCallback(() => {
    setDraftNodePositions({});
  }, [setDraftNodePositions]);

  const persistNodePositions = useCallback(
    (updates: GraphNodePositionUpdate[]) => {
      if (updates.length === 0) {
        return;
      }

      if (!graphStructureEditable) {
        setDraftNodePositions({});
        return;
      }

      const positions: NodePositionDraftMap = {};
      for (const update of updates) {
        const resolvedPosition = resolveStoredPositionForNodeUpdate(update);
        if (!resolvedPosition) {
          continue;
        }

        const [refNodeId, storedPosition] = resolvedPosition;
        positions[refNodeId] = storedPosition;
      }

      if (Object.keys(positions).length === 0) {
        return;
      }

      commitNodeDraftPositions(positions);
    },
    [commitNodeDraftPositions, graphStructureEditable, resolveStoredPositionForNodeUpdate, setDraftNodePositions]
  );

  const removeSelected = useCallback(() => {
    if (selectionState.linkId) {
      const removableLinkId = selectionState.linkId;
      const selectedLink = links.find((link) => link.id === removableLinkId);
      if (!selectedLink?.editable) {
        sessionEffects.clearSelection();
        sessionEffects.dismissDetailModalIf((detail) => detail.type === 'link' && detail.id === removableLinkId);
        return;
      }
      if (!graphStructureEditable) {
        return;
      }
      const committed = commitDocumentChange((current) => {
        const leafLink = indexes.leafLinkById.get(removableLinkId);
        if (!leafLink) {
          return current;
        }

        return removeLeafLinkFromDocument(current, leafLink);
      }, GRAPH_SEMANTIC_CHANGE);

      if (!committed) {
        return;
      }

      sessionEffects.clearSelection();
      sessionEffects.dismissDetailModalIf((detail) => detail.type === 'link' && detail.id === removableLinkId);
      return;
    }

    if (selectionState.nodeIds.length === 0) {
      return;
    }
    if (!graphStructureEditable) {
      return;
    }

    const selectedViewNodes = selectionState.nodeIds
      .map((nodeId) => viewNodeByViewId.get(nodeId))
      .filter((node): node is GraphViewNode => node != null)
      .filter((node) => !node.proxy);
    if (selectedViewNodes.length === 0) {
      return;
    }

    const removableNodeIds = new Set(selectedViewNodes.map((node) => node.refNodeId));
    const selectedNodeRecords = selectedViewNodes
      .map((node) => indexes.nodeById.get(node.refNodeId))
      .filter((node): node is AgentGraphViewNodeRecord => node != null);
    const selectedGroupIds = collectSelectedGroupIds(selectedNodeRecords).filter(
      (groupId) => groupId !== indexes.rootGroup?.id
    );
    const committed = commitDocumentChange((current) => {
      const groupById = new Map(current.groups.map((group) => [group.id, group]));
      const expandedRemovableGroupIds = collectRemovableGroupIds(groupById, [...selectedGroupIds]);
      // 根组永不下删；嵌套子组随选中一起删除。
      expandedRemovableGroupIds.delete(current.rootGroupId);
      const nodesUnderGroups = collectNodeIdsUnderGroups(groupById, expandedRemovableGroupIds);
      const doomedNodeIds = new Set([...removableNodeIds, ...nodesUnderGroups]);

      const removal = removeMatrixNodes(current, [...doomedNodeIds]);
      let next = removal.document;
      if (expandedRemovableGroupIds.size > 0) {
        next = {
          ...next,
          groups: next.groups
            .filter((group) => !expandedRemovableGroupIds.has(group.id))
            .map((group) => ({
              ...group,
              children: group.children.filter((child) => !expandedRemovableGroupIds.has(child.nodeId)),
            })),
          layout: next.layout
            ? {
                nodes: Object.fromEntries(
                  Object.entries(next.layout.nodes).filter(([nodeId]) => !expandedRemovableGroupIds.has(nodeId))
                ),
              }
            : next.layout,
        };
      }
      return next;
    }, GRAPH_SEMANTIC_CHANGE);

    if (!committed) {
      return;
    }

    sessionEffects.clearSelection();
    sessionEffects.dismissDetailModalIf((detail) => detail.type === 'node' && removableNodeIds.has(detail.id));
  }, [
    commitDocumentChange,
    graphStructureEditable,
    indexes.leafLinkById,
    indexes.nodeById,
    indexes.rootGroup?.id,
    links,
    selectionState,
    sessionEffects.clearSelection,
    sessionEffects.dismissDetailModalIf,
    viewNodeByViewId,
  ]);

  const addNeuronAt = useCallback(
    (x: number, y: number) => {
      if (!isBrainCanvasEditableScope(currentContainerKind) || !graphStructureEditable) {
        return null;
      }

      const siblingIndex = currentChildren.filter((child) => child.kind === 'neuron').length + 1;
      const storedPosition = toStoredPosition({ x, y }, currentScope);
      let createdNeuronId: string | null = null;
      setDocument((current) => {
        if (!isCurrentDocumentStructurallyEditable(current)) {
          return current;
        }

        const currentGroupId = resolveCurrentDocumentGroupId(current, navigationPath);
        if (!currentGroupId) {
          return current;
        }

        const nextNeuronId = `neuron-${getNextNumericId(getAllDocumentNodeIds(current), 'neuron-')}`;
        const nextNeuron: MatrixNeuronSpec = {
          id: nextNeuronId,
          kind: 'neuron',
          label: `神经元${siblingIndex}`,
          params: { ...DEFAULT_NEURON_PARAMS },
          initialState: {
            v: -65,
          },
        };
        createdNeuronId = nextNeuronId;
        return updateDocumentLayoutNodeState(
          appendChildToGroup(appendMatrixNode(current, nextNeuron), currentGroupId, {
            scope: 'neuron',
            nodeId: nextNeuronId,
          }),
          nextNeuronId,
          (layoutNode) => ({
            ...layoutNode,
            position: storedPosition,
          })
        );
      }, GRAPH_SEMANTIC_CHANGE);
      if (!createdNeuronId) {
        return null;
      }
      sessionEffects.scheduleFocusNode(createdNeuronId);
      return createdNeuronId;
    },
    [currentChildren, currentContainerKind, currentScope, graphStructureEditable, navigationPath, sessionEffects.scheduleFocusNode, setDocument]
  );

  const addNeuronGroupAt = useCallback(
    (x: number, y: number) => {
      if (!isBrainCanvasEditableScope(currentContainerKind) || !graphStructureEditable) {
        return null;
      }

      const groupIndex = currentChildren.filter((child) => child.kind === 'neuron-group').length + 1;
      const storedPosition = toStoredPosition({ x, y }, currentScope);
      let createdGroupId: string | null = null;

      setDocument((current) => {
        if (!isCurrentDocumentStructurallyEditable(current)) {
          return current;
        }

        const currentGroupId = resolveCurrentDocumentGroupId(current, navigationPath);
        if (!currentGroupId) {
          return current;
        }

        const nextGroupId = `group-${getNextNumericId(getAllDocumentNodeIds(current), 'group-')}`;
        createdGroupId = nextGroupId;
        return updateDocumentLayoutNodeState(
          appendChildToGroup(
            {
              ...current,
              groups: [
                ...current.groups,
                {
                  id: nextGroupId,
                  label: `神经元组${groupIndex}`,
                  children: [],
                },
              ],
            },
            currentGroupId,
            { scope: 'group', nodeId: nextGroupId }
          ),
          nextGroupId,
          (layoutNode) => ({
            ...layoutNode,
            position: storedPosition,
          })
        );
      }, GRAPH_SEMANTIC_CHANGE);
      if (!createdGroupId) {
        return null;
      }
      sessionEffects.scheduleFocusNode(createdGroupId);
      return createdGroupId;
    },
    [currentChildren, currentContainerKind, currentScope, graphStructureEditable, navigationPath, sessionEffects.scheduleFocusNode, setDocument]
  );

  /** 右键画布新建神经元簇：领域物化 count 个按分布采样的神经元 + 分组 + 局部网格布局。 */
  const appendNeuronClusterAt = useCallback(
    (
      kind: NeuronClusterKind,
      x: number,
      y: number,
      options: { count: number; jitter: number; label?: string }
    ) => {
      if (!isBrainCanvasEditableScope(currentContainerKind) || !graphStructureEditable) {
        return null;
      }

      const siblingIndex = currentChildren.filter((child) => child.kind === 'neuron-group').length + 1;
      const storedPosition = toStoredPosition({ x, y }, currentScope);
      let createdGroupId: string | null = null;

      setDocument((current) => {
        if (!isCurrentDocumentStructurallyEditable(current)) {
          return current;
        }

        const currentGroupId = resolveCurrentDocumentGroupId(current, navigationPath);
        if (!currentGroupId) {
          return current;
        }

        const nextGroupId = `cluster-${getNextNumericId(getAllDocumentNodeIds(current), 'cluster-')}`;
        const result = appendNeuronCluster(current, {
          parentGroupId: currentGroupId,
          clusterGroupId: nextGroupId,
          label: options.label?.trim() || `${kind === 'E' ? 'E 簇' : 'I 簇'}${siblingIndex}`,
          distribution: { kind, jitter: options.jitter },
          count: options.count,
          position: storedPosition,
          seed: Math.floor(Math.random() * 0x7fffffff),
        });
        if (!result.ok) {
          return current;
        }

        createdGroupId = nextGroupId;
        return result.document;
      }, GRAPH_SEMANTIC_CHANGE);
      if (!createdGroupId) {
        return null;
      }
      sessionEffects.scheduleFocusNode(createdGroupId);
      return createdGroupId;
    },
    [currentChildren, currentContainerKind, currentScope, graphStructureEditable, navigationPath, sessionEffects.scheduleFocusNode, setDocument]
  );

  const createNeuronAndConnectAt = useCallback(
    (sourceNodeIds: string[], x: number, y: number) => {
      if (!isBrainCanvasEditableScope(currentContainerKind) || !graphStructureEditable) {
        return;
      }

      const siblingIndex = currentChildren.filter((child) => child.kind === 'neuron').length + 1;
      const nextNeuronId = `neuron-${getNextNumericId(indexes.nodeById.keys(), 'neuron-')}`;
      const nextTargetNode: GraphViewNode = {
        id: nextNeuronId,
        viewId: nextNeuronId,
        refNodeId: nextNeuronId,
        rootContainer: false,
        label: nextNeuronId,
        kind: 'neuron',
        x,
        y,
        width: AGENT_GRAPH_LEAF_NODE_SIZE,
        height: AGENT_GRAPH_LEAF_NODE_SIZE,
        parentId: navigationPath.at(-1) ?? null,
        detail: '',
        editable: true,
        navigable: false,
        leaf: true,
        proxy: false,
        movable: true,
        local: true,
        previewOnly: false,
        direction: 'internal',
        connectableSource: true,
        connectableTarget: true,
        expanded: false,
        expansionParentId: null,
        expansionOffsetX: 0,
        expansionOffsetY: 0,
        runtimeInstalled: true,
        runtimeInstalledLeafCount: 1,
        clusterKind: null,
      };

      const uniqueSourceNodeIds = uniqueIds(sourceNodeIds);
      const incomingSourceIds: string[] = [];

      for (const sourceNodeId of uniqueSourceNodeIds) {
        const sourceViewNode = viewNodeByViewId.get(sourceNodeId);
        if (!sourceViewNode) {
          continue;
        }

        const sourceNode = indexes.nodeById.get(sourceViewNode.refNodeId);
        if (!isDocumentLeafNodeRecord(sourceNode)) {
          continue;
        }

        if (
          !canGraphNodesConnect({
            sourceNode: sourceViewNode,
            targetNode: nextTargetNode,
            currentScope,
            localLeafIds,
          })
        ) {
          continue;
        }

        incomingSourceIds.push(sourceNode.refNodeId);
      }

      if (incomingSourceIds.length === 0) {
        return;
      }

      let createdNeuronId: string | null = null;
      let createdLinkId: string | null = null;
      setDocument((current) => {
        if (!isCurrentDocumentStructurallyEditable(current)) {
          return current;
        }

        const currentGroupId = resolveCurrentDocumentGroupId(current, navigationPath);
        if (!currentGroupId) {
          return current;
        }

        const resolvedNeuronId = `neuron-${getNextNumericId(getAllDocumentNodeIds(current), 'neuron-')}`;
        const result = tryCreateNeuronAndConnectInGroup(current, {
          parentGroupId: currentGroupId,
          neuron: {
            id: resolvedNeuronId,
            kind: 'neuron',
            label: `神经元${siblingIndex}`,
            params: { ...DEFAULT_NEURON_PARAMS },
            initialState: {
              v: -65,
            },
          },
          position: toStoredPosition({ x, y }, currentScope),
          links: incomingSourceIds.map((sourceId) => ({
            kind: 'chem' as const,
            direction: 'incoming' as const,
            peerNodeId: sourceId,
            weight: DEFAULT_LINK_WEIGHT,
          })),
        });
        if (!isAcceptedGraphEdit(result)) {
          return current;
        }

        createdNeuronId = resolvedNeuronId;
        createdLinkId = incomingSourceIds.length > 0
          ? createChemLeafLinkId(incomingSourceIds.at(-1)!, resolvedNeuronId)
          : null;
        return result.document;
      }, GRAPH_SEMANTIC_CHANGE);
      if (!createdNeuronId) {
        return;
      }
      sessionEffects.scheduleFocusNode(createdNeuronId);
      sessionEffects.scheduleFocusLink(createdLinkId);
    },
    [
      currentChildren,
      currentContainerKind,
      currentScope,
      graphStructureEditable,
      indexes.nodeById,
      localLeafIds,
      navigationPath,
      sessionEffects.scheduleFocusNode,
      sessionEffects.scheduleFocusLink,
      setDocument,
      viewNodeByViewId,
    ]
  );

  const addInputSignalAt = useCallback(
    (x: number, y: number) => {
      if (currentScope !== 'root' || !graphStructureEditable) {
        return null;
      }

      let createdSignalNodeId: string | null = null;
      setDocument((current) => {
        if (!isCurrentDocumentStructurallyEditable(current)) {
          return current;
        }

        const nextIndex = getNextNumericId(getSignalNodeIds(current), 'input-signal-');
        const nextNodeId = `input-signal-${nextIndex}`;
        createdSignalNodeId = nextNodeId;

        return updateDocumentLayoutNodeState(
          appendChildToGroup(
            appendMatrixNode(current, {
              id: nextNodeId,
              kind: 'input',
              source: 'vision.R.0',
            }),
            current.rootGroupId,
            { scope: 'signal', nodeId: nextNodeId }
          ),
          nextNodeId,
          (layoutNode) => ({
            ...layoutNode,
            position: toStoredPosition({ x, y }, 'root'),
          })
        );
      }, GRAPH_SEMANTIC_CHANGE);

      if (!createdSignalNodeId) {
        return null;
      }

      sessionEffects.scheduleFocusNode(createdSignalNodeId);
      return createdSignalNodeId;
    },
    [currentScope, graphStructureEditable, sessionEffects.scheduleFocusNode, setDocument]
  );

  const addOutputSignalAt = useCallback(
    (x: number, y: number) => {
      if (currentScope !== 'root' || !graphStructureEditable) {
        return null;
      }

      let createdSignalNodeId: string | null = null;
      setDocument((current) => {
        if (!isCurrentDocumentStructurallyEditable(current)) {
          return current;
        }

        const nextIndex = getNextNumericId(getSignalNodeIds(current), 'output-signal-');
        const nextNodeId = `output-signal-${nextIndex}`;
        createdSignalNodeId = nextNodeId;

        return updateDocumentLayoutNodeState(
          appendChildToGroup(
            appendMatrixNode(current, {
              id: nextNodeId,
              kind: 'output',
              target: 'action.move-forward',
              decayPerSecond: DEFAULT_OUTPUT_DECAY_PER_SECOND,
            }),
            current.rootGroupId,
            { scope: 'signal', nodeId: nextNodeId }
          ),
          nextNodeId,
          (layoutNode) => ({
            ...layoutNode,
            position: toStoredPosition({ x, y }, 'root'),
          })
        );
      }, GRAPH_SEMANTIC_CHANGE);

      if (!createdSignalNodeId) {
        return null;
      }

      sessionEffects.scheduleFocusNode(createdSignalNodeId);
      return createdSignalNodeId;
    },
    [currentScope, graphStructureEditable, sessionEffects.scheduleFocusNode, setDocument]
  );

  const aggregateSelectedNodes = useCallback(() => {
    if (
      !isBrainCanvasEditableScope(currentContainerKind) ||
      selectionState.nodeIds.length < 2 ||
      !graphStructureEditable
    ) {
      return;
    }

    const selectedNodeIdSet = new Set(
      selectionState.nodeIds
        .map((nodeId) => resolveViewNode(viewNodeByViewId, nodeId)?.refNodeId)
        .filter((nodeId): nodeId is string => Boolean(nodeId))
    );
    const selectedChildren = currentChildren.filter((child) => selectedNodeIdSet.has(child.refNodeId));
    if (selectedChildren.length < 2) {
      return;
    }

    const selectedViewNodes = selectedChildren
      .map((child) => viewNodeByViewId.get(child.id))
      .filter((node): node is GraphViewNode => node != null && !node.proxy);
    if (selectedViewNodes.length !== selectedChildren.length) {
      return;
    }

    const minX = Math.min(...selectedViewNodes.map((node) => node.x));
    const minY = Math.min(...selectedViewNodes.map((node) => node.y));
    const groupIndex = currentChildren.filter((child) => child.kind === 'neuron-group').length + 1;
    let createdGroupId: string | null = null;
    setDocument((current) => {
      if (!isCurrentDocumentStructurallyEditable(current)) {
        return current;
      }

      const currentGroupId = resolveCurrentDocumentGroupId(current, navigationPath);
      if (!currentGroupId) {
        return current;
      }

      const nextGroupId = `group-${getNextNumericId(getAllDocumentNodeIds(current), 'group-')}`;
      const result = tryAggregateDocumentNodesIntoGroup(current, {
        parentGroupId: currentGroupId,
        selectedNodeIds: selectedChildren.map((child) => child.refNodeId),
        nextGroupId,
        nextGroupLabel: `神经元组${groupIndex}`,
        nextGroupPosition: toStoredPosition({ x: minX, y: minY }, currentScope),
        childPositionsById: Object.fromEntries(
          selectedChildren.map((child) => {
            const viewNode = viewNodeByViewId.get(child.id);
            return [
              child.refNodeId,
              viewNode
                ? {
                    x: Math.round(viewNode.x - minX),
                    y: Math.round(viewNode.y - minY),
                  }
                : { x: 0, y: 0 },
            ];
          })
        ),
      });
      if (!isAcceptedGraphEdit(result)) {
        return current;
      }

      createdGroupId = nextGroupId;
      return result.document;
    }, GRAPH_SEMANTIC_CHANGE);
    if (!createdGroupId) {
      return;
    }
    sessionEffects.scheduleFocusNode(createdGroupId);
    resetInteractionTransients({ closeDetailModal: true });
  }, [
    currentChildren,
    currentContainerKind,
    currentScope,
    graphStructureEditable,
    navigationPath,
    resetInteractionTransients,
    sessionEffects.scheduleFocusNode,
    selectionState.nodeIds,
    setDocument,
    viewNodeByViewId,
  ]);

  const ungroupNode = useCallback(
    (nodeId: string) => {
      if (!isBrainCanvasEditableScope(currentContainerKind) || !graphStructureEditable) {
        return;
      }

      const targetGroupViewNode = resolveViewNode(viewNodeByViewId, nodeId);
      const targetGroupRefNodeId = targetGroupViewNode?.refNodeId ?? nodeId;
      const targetGroup = currentChildren.find((child) => child.id === targetGroupRefNodeId);
      if (!targetGroup || targetGroup.kind !== 'neuron-group') {
        return;
      }

      const committed = commitDocumentChange((current) => {
        const currentGroupId = resolveCurrentDocumentGroupId(current, navigationPath);
        if (!currentGroupId) {
          return current;
        }

        const result = tryUngroupDocumentGroup(current, currentGroupId, targetGroup.refNodeId);
        if (!isAcceptedGraphEdit(result)) {
          return current;
        }

        return result.document;
      }, GRAPH_SEMANTIC_CHANGE);
      if (!committed) {
        return;
      }
      resetInteractionTransients({ clearSelection: true, closeDetailModal: true });
    },
    [
      commitDocumentChange,
      currentChildren,
      currentContainerKind,
      graphStructureEditable,
      navigationPath,
      resetInteractionTransients,
      viewNodeByViewId,
    ]
  );

  const toggleGroupExpanded = useCallback(
    (nodeId: string) => {
      if (!graphStructureEditable) {
        return;
      }

      const viewNode = viewNodeByViewId.get(nodeId);
      const layoutNodeId = viewNode?.refNodeId ?? nodeId;
      setDocument(
        (current) => {
          if (!isCurrentDocumentStructurallyEditable(current)) {
            return current;
          }

          return updateDocumentLayoutNodeState(current, layoutNodeId, (layoutNode) => ({
            ...layoutNode,
            collapsed: layoutNode.collapsed === false ? true : false,
          }));
        },
        GRAPH_LAYOUT_ONLY_CHANGE
      );
      resetInteractionTransients({ clearSelection: true });
    },
    [graphStructureEditable, resetInteractionTransients, setDocument, viewNodeByViewId]
  );

  const moveNodeOutToParent = useCallback(
    (nodeId: string) => {
      if (currentContainerKind !== 'neuron-group' || !graphStructureEditable) {
        return;
      }

      const viewNode = resolveViewNode(viewNodeByViewId, nodeId);
      const targetRefNodeId = viewNode?.refNodeId ?? nodeId;
      const targetNode =
        currentChildren.find((child) => child.refNodeId === targetRefNodeId) ??
        indexes.nodeById.get(targetRefNodeId) ??
        null;
      if (!targetNode) {
        return;
      }

      const sourceGroupId =
        viewNode?.expansionParentId ??
        navigationPath[navigationPath.length - 1] ??
        null;
      if (!sourceGroupId) {
        return;
      }

      const parentGroupId = indexes.parentGroupIdByNodeId.get(sourceGroupId) ?? null;
      if (!parentGroupId) {
        return;
      }

      const currentViewNode = viewNodeByViewId.get(nodeId);
      const nextPosition =
        currentViewNode
          ? toStoredPositionForScope(
              {
                x: currentViewNode.x,
                y: currentViewNode.y,
              },
              currentScope
            )
          : undefined;

      const committed = commitDocumentChange((current) => {
        const result = tryReparentDocumentNode(current, {
          nodeId: targetNode.refNodeId,
          fromGroupId: sourceGroupId,
          toGroupId: parentGroupId,
          nextPosition,
        });
        if (!isAcceptedGraphEdit(result)) {
          return current;
        }

        return result.document;
      }, GRAPH_SEMANTIC_CHANGE);

      if (!committed) {
        return;
      }

      resetInteractionTransients({ clearSelection: true, closeDetailModal: true });
      sessionEffects.scheduleFocusNode(targetNode.refNodeId);
    },
    [
      commitDocumentChange,
      currentChildren,
      currentContainerKind,
      graphStructureEditable,
      indexes.parentGroupIdByNodeId,
      navigationPath,
      resetInteractionTransients,
      sessionEffects,
      viewNodeByViewId,
    ]
  );

  const moveSelectionIntoGroup = useCallback(
    (nodeId: string) => {
      if (!isBrainCanvasEditableScope(currentContainerKind) || !graphStructureEditable) {
        return;
      }

      const targetGroupViewNode = resolveViewNode(viewNodeByViewId, nodeId);
      const targetGroupRefNodeId = targetGroupViewNode?.refNodeId ?? nodeId;
      const targetGroup = currentChildren.find((child) => child.refNodeId === targetGroupRefNodeId);
      if (!targetGroup || targetGroup.kind !== 'neuron-group') {
        return;
      }

      const currentGroupId = navigationPath[navigationPath.length - 1] ?? null;
      const resolvedCurrentGroupId = currentGroupId ?? indexes.rootGroup?.id ?? null;
      if (!resolvedCurrentGroupId) {
        return;
      }

      const selectedRefNodeIds = uniqueIds(
        selectionState.nodeIds
          .map((selectedNodeId) => resolveViewNode(viewNodeByViewId, selectedNodeId)?.refNodeId ?? null)
          .filter((selectedNodeId): selectedNodeId is string => selectedNodeId != null)
          .filter((selectedNodeId) => selectedNodeId !== targetGroup.refNodeId)
      );

      if (selectedRefNodeIds.length === 0) {
        return;
      }

      const targetGroupView = viewNodeByViewId.get(nodeId) ?? null;
      const viewNodeByRefNodeId = new Map<string, GraphViewNode>();
      for (const candidate of viewNodeByViewId.values()) {
        if (!viewNodeByRefNodeId.has(candidate.refNodeId)) {
          viewNodeByRefNodeId.set(candidate.refNodeId, candidate);
        }
      }

      let committedAny = false;
      commitDocumentChange((current) => {
        let next = current;
        for (const selectedRefNodeId of selectedRefNodeIds) {
          const selectedViewNode = viewNodeByRefNodeId.get(selectedRefNodeId) ?? null;
          const nextPosition =
            selectedViewNode && targetGroupView
              ? {
                  x: Math.max(0, Math.round(selectedViewNode.x - targetGroupView.x)),
                  y: Math.max(0, Math.round(selectedViewNode.y - targetGroupView.y)),
                }
              : undefined;
          const result = tryReparentDocumentNode(next, {
            nodeId: selectedRefNodeId,
            fromGroupId: resolvedCurrentGroupId,
            toGroupId: targetGroup.refNodeId,
            nextPosition,
          });
          if (!isAcceptedGraphEdit(result)) {
            return current;
          }
          next = result.document;
          committedAny = true;
        }

        return next;
      }, GRAPH_SEMANTIC_CHANGE);

      if (!committedAny) {
        return;
      }

      resetInteractionTransients({ closeDetailModal: true });
      sessionEffects.scheduleFocusNode(targetGroup.refNodeId);
    },
    [
      commitDocumentChange,
      currentChildren,
      currentContainerKind,
      graphStructureEditable,
      navigationPath,
      selectionState.nodeIds,
      resetInteractionTransients,
      sessionEffects,
      viewNodeByViewId,
    ]
  );

  return {
    connectSourceNodesToTarget,
    updateNodePositionsInDraft,
    discardNodeDraftPositions,
    persistNodePositions,
    removeSelected,
    addNeuronAt,
    addNeuronGroupAt,
    appendNeuronClusterAt,
    addInputSignalAt,
    addOutputSignalAt,
    createNeuronAndConnectAt,
    aggregateSelectedNodes,
    ungroupNode,
    toggleGroupExpanded,
    moveNodeOutToParent,
    moveSelectionIntoGroup,
    updateNodeLabelAndParams,
    updateLinkWeight,
    updateAggregateLinks,
  };
};
