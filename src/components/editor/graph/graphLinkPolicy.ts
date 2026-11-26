export interface GraphLinkPolicyNode {
  refNodeId: string;
  kind: 'neuron-group' | 'neuron' | 'signal';
  leaf: boolean;
  proxy: boolean;
  local: boolean;
  previewOnly?: boolean;
  direction: 'input' | 'output' | 'internal';
}

export interface GraphLinkCapabilities {
  canSource: boolean;
  canTarget: boolean;
}

export const getGraphLinkCapabilities = (
  node: GraphLinkPolicyNode,
  currentScope: 'root' | 'child'
): GraphLinkCapabilities => {
  const interactiveLeaf =
    node.leaf &&
    node.local &&
    (currentScope === 'child' || currentScope === 'root') &&
    node.previewOnly !== true;
  if (!interactiveLeaf) {
    return {
      canSource: false,
      canTarget: false,
    };
  }

  if (node.proxy) {
    return {
      canSource: node.direction === 'input',
      canTarget: node.direction === 'output',
    };
  }

  if (node.kind === 'neuron') {
    return {
      canSource: true,
      canTarget: true,
    };
  }

  if (node.kind === 'signal') {
    return {
      canSource: node.direction === 'input',
      canTarget: node.direction === 'output',
    };
  }

  return {
    canSource: false,
    canTarget: false,
  };
};

/**
 * 组间（簇间）连线能力：折叠的本地分组节点可以作为全连接的源/汇。
 * 叶子策略保持 getGraphLinkCapabilities 不变；组间配对规则在这里单独判定。
 */
export const getGroupLinkCapabilities = (
  node: GraphLinkPolicyNode,
  currentScope: 'root' | 'child'
): GraphLinkCapabilities => {
  const interactiveGroup =
    node.kind === 'neuron-group' &&
    !node.leaf &&
    node.local &&
    !node.proxy &&
    node.previewOnly !== true &&
    (currentScope === 'child' || currentScope === 'root');

  return {
    canSource: interactiveGroup,
    canTarget: interactiveGroup,
  };
};

export const canGraphNodeInitiateLink = (
  node: GraphLinkPolicyNode,
  currentScope: 'root' | 'child'
) => getGraphLinkCapabilities(node, currentScope).canSource || getGroupLinkCapabilities(node, currentScope).canSource;

export const canGraphNodeReceiveLink = (
  node: GraphLinkPolicyNode,
  currentScope: 'root' | 'child'
) => getGraphLinkCapabilities(node, currentScope).canTarget || getGroupLinkCapabilities(node, currentScope).canTarget;

export const canGraphNodesConnect = ({
  sourceNode,
  targetNode,
  currentScope,
  localLeafIds,
}: {
  sourceNode: GraphLinkPolicyNode;
  targetNode: GraphLinkPolicyNode;
  currentScope: 'root' | 'child';
  localLeafIds: Set<string>;
}) => {
  const sourceLeafCaps = getGraphLinkCapabilities(sourceNode, currentScope);
  const targetLeafCaps = getGraphLinkCapabilities(targetNode, currentScope);
  if (sourceLeafCaps.canSource && targetLeafCaps.canTarget) {
    if (sourceNode.refNodeId === targetNode.refNodeId) {
      return false;
    }

    const sourceIsLocalLeaf = localLeafIds.has(sourceNode.refNodeId);
    const targetIsLocalLeaf = localLeafIds.has(targetNode.refNodeId);

    return sourceIsLocalLeaf || targetIsLocalLeaf;
  }

  // 组间（簇间）配对：两端必须都是分组节点；语义由命令层物化为成员闭包全连接。
  const sourceGroupCaps = getGroupLinkCapabilities(sourceNode, currentScope);
  const targetGroupCaps = getGroupLinkCapabilities(targetNode, currentScope);
  if (sourceGroupCaps.canSource && targetGroupCaps.canTarget) {
    return sourceNode.refNodeId !== targetNode.refNodeId;
  }

  return false;
};
