import type {
  MatrixAgentDocument,
  MatrixGroup,
  MatrixGroupChildRef,
  MatrixNeuronSpec,
} from '../../../domain/brain';
import {
  appendMatrixNode,
  collectMatrixDocumentIssues,
  isNeuronNode,
  resolveNodeKindScope,
  withChemEntry,
  withGapPair,
} from '../../../domain/brain';
import type { Position } from '../../../domain/brain/shared';

/**
 * 矩阵文档上的图编辑变换（聚合成组/解组/建神经元并连线/改挂父组）。
 * 所有函数先校验当前文档结构，再校验前置条件，最后校验结果文档；任一步失败即拒绝整次编辑。
 */

const updateGroupById = (
  groups: MatrixGroup[],
  groupId: string,
  updater: (group: MatrixGroup) => MatrixGroup
): MatrixGroup[] => groups.map((group) => (group.id === groupId ? updater(group) : group));

const withLayoutNodePosition = (document: MatrixAgentDocument, nodeId: string, position: Position): MatrixAgentDocument => ({
  ...document,
  layout: {
    ...(document.layout ?? {}),
    nodes: {
      ...(document.layout?.nodes ?? {}),
      [nodeId]: {
        ...(document.layout?.nodes[nodeId] ?? {}),
        position,
      },
    },
  },
});

export type AgentGraphEditingIssueCode =
  | 'invalid-document-structure'
  | 'missing-root-group'
  | 'missing-parent-group'
  | 'missing-target-group'
  | 'duplicate-node-id'
  | 'missing-node-reference'
  | 'insufficient-selection'
  | 'child-not-owned-by-parent'
  | 'invalid-link-endpoint'
  | 'cycle-detected';

export interface AgentGraphEditingIssue {
  code: AgentGraphEditingIssueCode;
  message: string;
}

export type AgentGraphEditingResult =
  | {
      ok: true;
      document: MatrixAgentDocument;
    }
  | {
      ok: false;
      reason: AgentGraphEditingIssueCode;
      issues: AgentGraphEditingIssue[];
    };

const acceptDocumentEdit = (document: MatrixAgentDocument): AgentGraphEditingResult => ({
  ok: true,
  document,
});

const rejectDocumentEdit = (issues: AgentGraphEditingIssue[]): AgentGraphEditingResult => ({
  ok: false,
  reason: issues[0].code,
  issues,
});

const createEditingIssue = (code: AgentGraphEditingIssueCode, message: string): AgentGraphEditingIssue => ({
  code,
  message,
});

const structuralIssuesToEditingIssues = (document: MatrixAgentDocument): AgentGraphEditingIssue[] =>
  collectMatrixDocumentIssues(document).map((issue) =>
    createEditingIssue('invalid-document-structure', issue.message)
  );

/** 与旧 brain 结构校验等价的前置门：编辑前后的文档都必须零结构问题。 */
const validateDocumentEdit = (
  document: MatrixAgentDocument,
  buildNextDocument: () => MatrixAgentDocument,
  preconditions: AgentGraphEditingIssue[] = []
): AgentGraphEditingResult => {
  const currentIssues = structuralIssuesToEditingIssues(document);
  if (currentIssues.length > 0) {
    return rejectDocumentEdit(currentIssues);
  }

  if (preconditions.length > 0) {
    return rejectDocumentEdit(preconditions);
  }

  const nextDocument = buildNextDocument();
  const nextIssues = structuralIssuesToEditingIssues(nextDocument);
  if (nextIssues.length > 0) {
    return rejectDocumentEdit(nextIssues);
  }

  return acceptDocumentEdit(nextDocument);
};

const hasDocumentIdCollision = (document: MatrixAgentDocument, candidateId: string): boolean =>
  document.nodes.some((node) => node.id === candidateId) ||
  document.groups.some((group) => group.id === candidateId);

const createChildRefForNode = (document: MatrixAgentDocument, nodeId: string): MatrixGroupChildRef | null => {
  const node = document.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) {
    return null;
  }

  return { scope: resolveNodeKindScope(node), nodeId };
};

const isSignalNode = (document: MatrixAgentDocument, nodeId: string): boolean => {
  const node = document.nodes.find((candidate) => candidate.id === nodeId);
  return node != null && !isNeuronNode(node);
};

export interface AggregateDocumentNodesInput {
  parentGroupId: string;
  selectedNodeIds: string[];
  nextGroupId: string;
  nextGroupLabel: string;
  nextGroupPosition: Position;
  childPositionsById: Record<string, Position>;
}

export const tryAggregateDocumentNodesIntoGroup = (
  document: MatrixAgentDocument,
  {
    parentGroupId,
    selectedNodeIds,
    nextGroupId,
    nextGroupLabel,
    nextGroupPosition,
    childPositionsById,
  }: AggregateDocumentNodesInput
): AgentGraphEditingResult => {
  const parentGroup = document.groups.find((group) => group.id === parentGroupId);
  if (!parentGroup) {
    return rejectDocumentEdit([
      createEditingIssue('missing-parent-group', `Cannot aggregate nodes into missing parent group "${parentGroupId}".`),
    ]);
  }

  const selectedNodeIdsUnique = [...new Set(selectedNodeIds)];
  const preconditions: AgentGraphEditingIssue[] = [];
  if (selectedNodeIdsUnique.length < 2) {
    preconditions.push(
      createEditingIssue('insufficient-selection', 'Cannot aggregate fewer than two selected child nodes.')
    );
  }

  const parentChildIds = new Set(parentGroup.children.map((child) => child.nodeId));
  const missingSelectedNodeId = selectedNodeIdsUnique.find((nodeId) => {
    if (parentChildIds.has(nodeId)) {
      return false;
    }
    // 未被分组引用的信号节点允许直接从 root 层选入新组。
    return !isSignalNode(document, nodeId);
  });
  if (missingSelectedNodeId) {
    preconditions.push(
      createEditingIssue(
        'child-not-owned-by-parent',
        `Cannot aggregate node "${missingSelectedNodeId}" because it is not a child of group "${parentGroupId}".`
      )
    );
  }

  if (hasDocumentIdCollision(document, nextGroupId)) {
    preconditions.push(
      createEditingIssue(
        'duplicate-node-id',
        `Cannot create group "${nextGroupId}" because that node or group id already exists.`
      )
    );
  }

  const selectedNodeIdSet = new Set(selectedNodeIdsUnique);
  return validateDocumentEdit(document, () => {
    const selectedChildren = selectedNodeIdsUnique
      .map((nodeId) =>
        parentGroup.children.find((child) => child.nodeId === nodeId) ?? createChildRefForNode(document, nodeId)
      )
      .filter((child): child is MatrixGroupChildRef => child != null);

    const nextParentChildren: MatrixGroupChildRef[] = [];
    let inserted = false;
    for (const child of parentGroup.children) {
      if (selectedNodeIdSet.has(child.nodeId)) {
        if (!inserted) {
          nextParentChildren.push({ scope: 'group', nodeId: nextGroupId });
          inserted = true;
        }
        continue;
      }

      nextParentChildren.push(child);
    }
    if (!inserted) {
      nextParentChildren.push({ scope: 'group', nodeId: nextGroupId });
    }

    const nextGroup: MatrixGroup = {
      id: nextGroupId,
      label: nextGroupLabel,
      children: selectedChildren.map((child) => ({ ...child })),
    };

    let nextDocument: MatrixAgentDocument = {
      ...document,
      groups: [
        ...updateGroupById(document.groups, parentGroupId, (group) => ({
          ...group,
          children: nextParentChildren,
        })),
        nextGroup,
      ],
    };

    nextDocument = withLayoutNodePosition(nextDocument, nextGroupId, nextGroupPosition);
    for (const child of selectedChildren) {
      const childPosition = childPositionsById[child.nodeId];
      if (!childPosition) {
        continue;
      }

      nextDocument = withLayoutNodePosition(nextDocument, child.nodeId, childPosition);
    }

    return nextDocument;
  }, preconditions);
};

export const aggregateDocumentNodesIntoGroup = (
  document: MatrixAgentDocument,
  input: AggregateDocumentNodesInput
): MatrixAgentDocument => {
  const result = tryAggregateDocumentNodesIntoGroup(document, input);
  return result.ok ? result.document : document;
};

export const tryUngroupDocumentGroup = (
  document: MatrixAgentDocument,
  parentGroupId: string,
  targetGroupId: string
): AgentGraphEditingResult => {
  const parentGroup = document.groups.find((group) => group.id === parentGroupId);
  if (!parentGroup) {
    return rejectDocumentEdit([
      createEditingIssue('missing-parent-group', `Cannot ungroup from missing parent group "${parentGroupId}".`),
    ]);
  }

  const targetGroup = document.groups.find((group) => group.id === targetGroupId);
  if (!targetGroup) {
    return rejectDocumentEdit([
      createEditingIssue('missing-target-group', `Cannot ungroup missing target group "${targetGroupId}".`),
    ]);
  }

  const targetIndex = parentGroup.children.findIndex(
    (child) => child.scope === 'group' && child.nodeId === targetGroupId
  );
  const preconditions =
    targetIndex < 0
      ? [
          createEditingIssue(
            'child-not-owned-by-parent',
            `Cannot ungroup group "${targetGroupId}" because it is not nested under "${parentGroupId}".`
          ),
        ]
      : [];

  return validateDocumentEdit(document, () => {
    const nextParentChildren = [
      ...parentGroup.children.slice(0, targetIndex),
      ...targetGroup.children.map((child) => ({ ...child })),
      ...parentGroup.children.slice(targetIndex + 1),
    ];
    const targetGroupPosition = document.layout?.nodes[targetGroupId]?.position ?? { x: 0, y: 0 };

    let nextDocument: MatrixAgentDocument = {
      ...document,
      groups: updateGroupById(
        document.groups.filter((group) => group.id !== targetGroupId),
        parentGroupId,
        (group) => ({
          ...group,
          children: nextParentChildren,
        })
      ),
      layout: document.layout
        ? {
            nodes: Object.fromEntries(
              Object.entries(document.layout.nodes).filter(([nodeId]) => nodeId !== targetGroupId)
            ),
          }
        : undefined,
    };

    // 子节点从组内局部坐标重投影回父组坐标系（与旧 ungroup 语义一致）。
    for (const child of targetGroup.children) {
      const childPosition = nextDocument.layout?.nodes[child.nodeId]?.position ?? { x: 0, y: 0 };
      nextDocument = withLayoutNodePosition(nextDocument, child.nodeId, {
        x: targetGroupPosition.x + childPosition.x,
        y: targetGroupPosition.y + childPosition.y,
      });
    }

    return nextDocument;
  }, preconditions);
};

export const ungroupDocumentGroup = (
  document: MatrixAgentDocument,
  parentGroupId: string,
  targetGroupId: string
): MatrixAgentDocument => {
  const result = tryUngroupDocumentGroup(document, parentGroupId, targetGroupId);
  return result.ok ? result.document : document;
};

/** 建新神经元时顺带建立的连接种子；方向相对新神经元而言。 */
export interface NeuronLinkSeed {
  kind: 'chem' | 'gap';
  direction: 'incoming' | 'outgoing';
  peerNodeId: string;
  weight: number;
}

export interface CreateNeuronAndConnectInput {
  parentGroupId: string;
  neuron: MatrixNeuronSpec;
  position: Position;
  links?: NeuronLinkSeed[];
}

export const tryCreateNeuronAndConnectInGroup = (
  document: MatrixAgentDocument,
  {
    parentGroupId,
    neuron,
    position,
    links = [],
  }: CreateNeuronAndConnectInput
): AgentGraphEditingResult => {
  const parentGroup = document.groups.find((group) => group.id === parentGroupId);
  if (!parentGroup) {
    return rejectDocumentEdit([
      createEditingIssue('missing-parent-group', `Cannot create neuron inside missing parent group "${parentGroupId}".`),
    ]);
  }

  const preconditions: AgentGraphEditingIssue[] = [];
  if (hasDocumentIdCollision(document, neuron.id)) {
    preconditions.push(
      createEditingIssue(
        'duplicate-node-id',
        `Cannot create neuron "${neuron.id}" because that node or group id already exists.`
      )
    );
  }

  for (const link of links) {
    const peer = document.nodes.find((candidate) => candidate.id === link.peerNodeId);
    if (!peer) {
      preconditions.push(
        createEditingIssue(
          'missing-node-reference',
          `Cannot connect neuron "${neuron.id}" to missing node "${link.peerNodeId}".`
        )
      );
      continue;
    }
    if (link.kind === 'gap' && !isNeuronNode(peer)) {
      preconditions.push(
        createEditingIssue(
          'invalid-link-endpoint',
          `Cannot create gap junction between "${neuron.id}" and "${link.peerNodeId}"; gap junctions are neuron-only.`
        )
      );
    }
  }

  return validateDocumentEdit(document, () => {
    let nextDocument = appendMatrixNode(document, neuron);
    nextDocument = {
      ...nextDocument,
      groups: updateGroupById(nextDocument.groups, parentGroupId, (group) => ({
        ...group,
        children: [...group.children, { scope: 'neuron', nodeId: neuron.id }],
      })),
    };

    const newIndex = nextDocument.nodes.length - 1;
    for (const link of links) {
      const peerIndex = nextDocument.nodes.findIndex((candidate) => candidate.id === link.peerNodeId);
      if (peerIndex < 0) {
        continue;
      }

      if (link.kind === 'gap') {
        nextDocument = withGapPair(nextDocument, newIndex, peerIndex, link.weight);
        continue;
      }

      nextDocument =
        link.direction === 'incoming'
          ? withChemEntry(nextDocument, peerIndex, newIndex, link.weight)
          : withChemEntry(nextDocument, newIndex, peerIndex, link.weight);
    }

    return withLayoutNodePosition(nextDocument, neuron.id, position);
  }, preconditions);
};

export const createNeuronAndConnectInGroup = (
  document: MatrixAgentDocument,
  input: CreateNeuronAndConnectInput
): MatrixAgentDocument => {
  const result = tryCreateNeuronAndConnectInGroup(document, input);
  return result.ok ? result.document : document;
};

export interface ReparentDocumentNodeInput {
  nodeId: string;
  fromGroupId: string;
  toGroupId: string;
  nextPosition?: Position;
}

const isGroupAncestorOf = (
  groupsById: Map<string, MatrixGroup>,
  ancestorId: string,
  targetGroupId: string
): boolean => {
  const target = groupsById.get(targetGroupId);
  if (!target) {
    return false;
  }

  for (const child of target.children) {
    if (child.scope !== 'group') {
      continue;
    }
    if (child.nodeId === ancestorId) {
      return true;
    }
    if (isGroupAncestorOf(groupsById, ancestorId, child.nodeId)) {
      return true;
    }
  }

  return false;
};

export const tryReparentDocumentNode = (
  document: MatrixAgentDocument,
  { nodeId, fromGroupId, toGroupId, nextPosition }: ReparentDocumentNodeInput
): AgentGraphEditingResult => {
  const fromGroup = document.groups.find((group) => group.id === fromGroupId);
  if (!fromGroup) {
    return rejectDocumentEdit([
      createEditingIssue('missing-parent-group', `Cannot move node "${nodeId}" from missing group "${fromGroupId}".`),
    ]);
  }

  const toGroup = document.groups.find((group) => group.id === toGroupId);
  if (!toGroup) {
    return rejectDocumentEdit([
      createEditingIssue('missing-target-group', `Cannot move node "${nodeId}" into missing group "${toGroupId}".`),
    ]);
  }

  const movingChild = fromGroup.children.find((child) => child.nodeId === nodeId);
  const preconditions: AgentGraphEditingIssue[] = [];
  if (!movingChild) {
    preconditions.push(
      createEditingIssue(
        'child-not-owned-by-parent',
        `Cannot move node "${nodeId}" because it is not owned by "${fromGroupId}".`
      )
    );
  }

  if (fromGroupId === toGroupId) {
    preconditions.push(
      createEditingIssue(
        'child-not-owned-by-parent',
        `Cannot move node "${nodeId}" into the same group "${toGroupId}".`
      )
    );
  }

  if (toGroup.children.some((child) => child.nodeId === nodeId)) {
    preconditions.push(
      createEditingIssue(
        'duplicate-node-id',
        `Cannot move node "${nodeId}" into "${toGroupId}" because it already owns that child reference.`
      )
    );
  }

  if (movingChild?.scope === 'group') {
    const groupsById = new Map(document.groups.map((group) => [group.id, group]));
    if (nodeId === toGroupId || isGroupAncestorOf(groupsById, toGroupId, nodeId)) {
      preconditions.push(
        createEditingIssue(
          'cycle-detected',
          `Cannot move group "${nodeId}" into descendant group "${toGroupId}".`
        )
      );
    }
  }

  if (preconditions.length > 0) {
    return rejectDocumentEdit(preconditions);
  }

  return validateDocumentEdit(document, () => {
    let nextDocument: MatrixAgentDocument = {
      ...document,
      groups: updateGroupById(
        updateGroupById(document.groups, fromGroupId, (group) => ({
          ...group,
          children: group.children.filter((child) => child.nodeId !== nodeId),
        })),
        toGroupId,
        (group) => ({
          ...group,
          children: [...group.children, { ...(movingChild as MatrixGroupChildRef) }],
        })
      ),
    };

    if (nextPosition) {
      nextDocument = withLayoutNodePosition(nextDocument, nodeId, nextPosition);
    }

    return nextDocument;
  });
};

export const reparentDocumentNode = (
  document: MatrixAgentDocument,
  input: ReparentDocumentNodeInput
): MatrixAgentDocument => {
  const result = tryReparentDocumentNode(document, input);
  return result.ok ? result.document : document;
};
