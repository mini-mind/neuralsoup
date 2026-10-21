import { removeMatrixNodes, type MatrixNodeRemovalResult } from './matrix-edit';
import { isInputNode, type MatrixAgentDocument } from './matrix-document';
import type { WorldRegistry } from './world-registry';

const VISION_SOURCE_PATTERN = /^vision\.([RGB])\.(\d+)$/;
const VISION_SIGNAL_ID_PATTERN = /^vision-[RGB]-(\d+)$/;

const resolveVisionCellIndexFromSource = (source: string): number | null => {
  const match = source.match(VISION_SOURCE_PATTERN);
  if (!match) {
    return null;
  }
  const cellIndex = Number.parseInt(match[2] ?? '', 10);
  return Number.isFinite(cellIndex) ? cellIndex : null;
};

/**
 * 视觉细胞数变化时的收敛：删掉 cellIndex >= visionCells 的输入信号节点
 * （矩阵行列、分组引用、布局随之剪枝）。只剪不增——新增细胞按用户显式接线处理，与旧 reconcile 语义一致。
 */
export const reconcileMatrixDocumentVisionCells = (
  document: MatrixAgentDocument,
  visionCells: number,
  _registry: WorldRegistry
): MatrixAgentDocument => {
  const doomedInputNodeIds = document.nodes
    .filter(isInputNode)
    .filter((node) => {
      const cellIndex = resolveVisionCellIndexFromSource(node.source);
      return cellIndex != null && cellIndex >= visionCells;
    })
    .map((node) => node.id);

  const result = removeMatrixNodes(document, doomedInputNodeIds);
  return pruneLegacyVisionLayout(result, visionCells);
};

const pruneLegacyVisionLayout = (result: MatrixNodeRemovalResult, visionCells: number): MatrixAgentDocument => {
  const document = result.document;
  if (!document.layout) {
    return document;
  }

  const entries = Object.entries(document.layout.nodes).filter(([nodeId]) => {
    const signalMatch = nodeId.match(VISION_SIGNAL_ID_PATTERN);
    if (signalMatch) {
      return Number.parseInt(signalMatch[1] ?? '-1', 10) < visionCells;
    }
    return true;
  });

  return {
    ...document,
    layout: { nodes: Object.fromEntries(entries) },
  };
};
