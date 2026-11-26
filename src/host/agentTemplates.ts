import type { MatrixAgentDocument } from '../domain/brain';
import {
  appendNeuronCluster,
  connectNeuronClustersFully,
  removeMatrixNodes,
  withChemEntry,
} from '../domain/brain';
import {
  createVisionActionSeedAgentDocument,
} from './visionActionProfile';

/**
 * 神经系统模板注册表：新建项目时按模板物化初始 MatrixAgentDocument。
 * 模板只是种子文档工厂——产物是普通矩阵文档，之后的一切编辑走常规链路。
 */

export interface AgentTemplate {
  id: string;
  label: string;
  description: string;
  createDocument: (visionCells: number, name: string) => MatrixAgentDocument;
}

const E_CLUSTER_GROUP_ID = 'cluster-e';
const I_CLUSTER_GROUP_ID = 'cluster-i';
const E_CLUSTER_SIZE = 8;
const I_CLUSTER_SIZE = 4;

const setChemById = (
  document: MatrixAgentDocument,
  sourceId: string,
  targetId: string,
  weight: number
): MatrixAgentDocument => {
  const sourceIndex = document.nodes.findIndex((node) => node.id === sourceId);
  const targetIndex = document.nodes.findIndex((node) => node.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) {
    return document;
  }
  return withChemEntry(document, sourceIndex, targetIndex, weight);
};

/**
 * E/I 簇模板：去掉种子神经元，物化 E(8)/I(4) 两簇，
 * 视觉输入全连接进 E 簇（增益 1），E 簇读出到动作输出（权重 1），
 * E→I 全连接（0.75），I→E 回返抑制（-0.4）。
 */
const createEIClusterAgentDocument = (
  visionCells: number,
  name: string
): MatrixAgentDocument => {
  const seeded = createVisionActionSeedAgentDocument(visionCells, name);
  const withoutSeedNeurons = removeMatrixNodes(seeded, ['neuron-1', 'neuron-2']).document;

  const withE = appendNeuronCluster(withoutSeedNeurons, {
    parentGroupId: 'root-group',
    clusterGroupId: E_CLUSTER_GROUP_ID,
    label: 'E 簇（兴奋）',
    distribution: { kind: 'E', jitter: 0.1 },
    count: E_CLUSTER_SIZE,
    position: { x: 60, y: 140 },
    seed: 20261024,
  });
  if (!withE.ok) {
    throw new Error(`E 簇模板物化失败：${withE.reason}`);
  }

  const withI = appendNeuronCluster(withE.document, {
    parentGroupId: 'root-group',
    clusterGroupId: I_CLUSTER_GROUP_ID,
    label: 'I 簇（抑制）',
    distribution: { kind: 'I', jitter: 0.1 },
    count: I_CLUSTER_SIZE,
    position: { x: 300, y: 180 },
    seed: 20261025,
  });
  if (!withI.ok) {
    throw new Error(`I 簇模板物化失败：${withI.reason}`);
  }

  let document = withI.document;

  const eMemberIds = withE.neuronIds;

  // 视觉输入 → E 簇全连接（输入增益 1）
  for (const node of document.nodes) {
    if (node.kind !== 'input') {
      continue;
    }
    for (const memberId of eMemberIds) {
      document = setChemById(document, node.id, memberId, 1);
    }
  }

  // E 簇 → 动作输出读出（权重 1）
  const outputIds = document.nodes
    .filter((node) => node.kind === 'output')
    .map((node) => node.id);
  for (const memberId of eMemberIds) {
    for (const outputId of outputIds) {
      document = setChemById(document, memberId, outputId, 1);
    }
  }

  // E→I 前馈 + I→E 回返抑制
  const eToI = connectNeuronClustersFully(document, {
    sourceGroupId: E_CLUSTER_GROUP_ID,
    targetGroupId: I_CLUSTER_GROUP_ID,
    weight: 0.75,
  });
  if (!eToI.ok) {
    throw new Error(`E→I 全连接失败：${eToI.reason}`);
  }
  const iToE = connectNeuronClustersFully(eToI.document, {
    sourceGroupId: I_CLUSTER_GROUP_ID,
    targetGroupId: E_CLUSTER_GROUP_ID,
    weight: -0.4,
  });
  if (!iToE.ok) {
    throw new Error(`I→E 全连接失败：${iToE.reason}`);
  }

  // 模板布局：E/I 簇居中，输出靠右（appendNeuronCluster 已写簇成员局部网格与簇位置）
  const layoutNodes = { ...(iToE.document.layout?.nodes ?? {}) };
  layoutNodes[E_CLUSTER_GROUP_ID] = {
    ...layoutNodes[E_CLUSTER_GROUP_ID],
    position: { x: 80, y: 150 },
  };
  layoutNodes[I_CLUSTER_GROUP_ID] = {
    ...layoutNodes[I_CLUSTER_GROUP_ID],
    position: { x: 340, y: 190 },
  };
  for (const [index, outputId] of outputIds.entries()) {
    layoutNodes[outputId] = { position: { x: 560, y: 130 + index * 70 } };
  }

  return { ...iToE.document, layout: { nodes: layoutNodes } };
};

export const AGENT_TEMPLATES: AgentTemplate[] = [
  {
    id: 'vision-action-seed',
    label: '视觉-动作种子网络',
    description: '两个种子神经元的经典视觉输入 → 动作输出回路，适合从零手工搭建。',
    createDocument: (visionCells, name) =>
      createVisionActionSeedAgentDocument(visionCells, name),
  },
  {
    id: 'e-i-cluster',
    label: 'E/I 簇网络',
    description: 'E(8)/I(4) 两簇全连接回路：视觉输入进 E 簇，I 簇回返抑制，E 簇读出动作。',
    createDocument: createEIClusterAgentDocument,
  },
];

export const DEFAULT_AGENT_TEMPLATE_ID = 'vision-action-seed';

export const findAgentTemplateById = (templateId: string): AgentTemplate | null =>
  AGENT_TEMPLATES.find((template) => template.id === templateId) ?? null;
