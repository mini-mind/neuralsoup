import {
  appendMatrixRowCol,
  removeMatrixIndex,
  type MatrixAgentDocument,
  type MatrixNode,
} from './matrix-document';

/**
 * 矩阵文档的纯编辑变换：节点增删时两张矩阵同步扩缩，
 * 分组 children 引用与画布布局同步剪枝。所有函数返回新文档，不改入参。
 */

export const appendMatrixNode = (document: MatrixAgentDocument, node: MatrixNode): MatrixAgentDocument => ({
  ...document,
  nodes: [...document.nodes, node],
  chem: appendMatrixRowCol(document.chem),
  gap: appendMatrixRowCol(document.gap),
});

export interface MatrixNodeRemovalResult {
  document: MatrixAgentDocument;
  removedNodeIds: string[];
}

export const removeMatrixNodes = (
  document: MatrixAgentDocument,
  nodeIds: readonly string[]
): MatrixNodeRemovalResult => {
  const doomed = new Set(nodeIds);
  const indexes = document.nodes
    .map((node, index) => (doomed.has(node.id) ? index : -1))
    .filter((index) => index >= 0)
    .sort((left, right) => right - left);

  if (indexes.length === 0) {
    return { document, removedNodeIds: [] };
  }

  let chem = document.chem;
  let gap = document.gap;
  for (const index of indexes) {
    chem = removeMatrixIndex(chem, index);
    gap = removeMatrixIndex(gap, index);
  }

  const keptNodes = document.nodes.filter((node) => !doomed.has(node.id));
  const removedNodeIds = document.nodes.filter((node) => doomed.has(node.id)).map((node) => node.id);

  return {
    document: {
      ...document,
      nodes: keptNodes,
      chem,
      gap,
      groups: document.groups.map((group) => ({
        ...group,
        children: group.children.filter((child) => !doomed.has(child.nodeId)),
      })),
      layout: document.layout
        ? {
            nodes: Object.fromEntries(
              Object.entries(document.layout.nodes).filter(([nodeId]) => !doomed.has(nodeId))
            ),
          }
        : undefined,
    },
    removedNodeIds,
  };
};

/** 写化学条目（单个有向格）。 */
export const withChemEntry = (document: MatrixAgentDocument, preIndex: number, postIndex: number, weight: number): MatrixAgentDocument => {
  if (preIndex === postIndex) {
    return document;
  }
  const chem = document.chem.map((row, rowIndex) =>
    rowIndex === preIndex ? row.map((value, colIndex) => (colIndex === postIndex ? weight : value)) : [...row]
  );
  return { ...document, chem };
};

/** 写电突触条目：对称双写。 */
export const withGapPair = (document: MatrixAgentDocument, leftIndex: number, rightIndex: number, strength: number): MatrixAgentDocument => {
  if (leftIndex === rightIndex) {
    return document;
  }
  const gap = document.gap.map((row) => [...row]);
  gap[leftIndex][rightIndex] = strength;
  gap[rightIndex][leftIndex] = strength;
  return { ...document, gap };
};
