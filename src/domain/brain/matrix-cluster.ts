import {
  collectMatrixDocumentIssues,
  isNeuronNode,
  type MatrixAgentDocument,
  type MatrixGroup,
  type MatrixNeuronSpec,
  type MatrixValidationIssue,
  type NeuronClusterKind,
} from './matrix-document';
import type { IzhikevichNeuronParameters, Position } from './shared';

/**
 * 神经元簇（cluster）的领域物化：簇只是"一组普通神经元 + 分组 + 视图 E/I 标识"，
 * 不引入新的矩阵语义。创建簇 = 一次性物化 count 个按参数分布采样的神经元；
 * 簇间全连接 = 在两张真实矩阵里写入成员闭包间的稠密 chem 块。
 * 采样用固定 seed 的确定性 RNG，同一 seed 产出同一批参数（可复现、可测试）。
 */

/** E = Regular Spiking（兴奋放行正权重），I = Fast Spiking（抑制放行负权重）。 */
export const CLUSTER_NEURON_PARAM_PRESETS: Record<NeuronClusterKind, IzhikevichNeuronParameters> = {
  E: { a: 0.02, b: 0.2, c: -65, d: 8, threshold: 30 },
  I: { a: 0.1, b: 0.2, c: -65, d: 2, threshold: 30 },
};

export const CLUSTER_NEURON_COUNT_MIN = 1;
export const CLUSTER_NEURON_COUNT_MAX = 200;
export const CLUSTER_JITTER_MIN = 0;
export const CLUSTER_JITTER_MAX = 1;

export interface NeuronClusterDistribution {
  kind: NeuronClusterKind;
  /** 均匀抖动比例，取值 [0,1]：参数在 base·(1±jitter) 内采样。 */
  jitter: number;
}

/** mulberry32：32 位种子确定性 RNG，输出 [0,1)。 */
export const createSeededRandom = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const sampleUniform = (base: number, jitter: number, random: () => number): number =>
  base * (1 - jitter + 2 * jitter * random());

const sampleThreshold = (base: number, jitter: number, random: () => number): number =>
  base * (1 + jitter * random());

const roundParam = (value: number): number => Number(value.toFixed(6));

/**
 * 采样单个簇成员的 Izhikevich 参数：
 * a/b/c/d 在 base·(1±jitter) 内均匀采样；threshold 只向上抖动（不低于基线发放阈值）；
 * 初始膜电位在 [-70,-60] 内采样。jitter=0 时严格等于预设基线。
 */
export const sampleClusterNeuronParams = (
  distribution: NeuronClusterDistribution,
  random: () => number
): IzhikevichNeuronParameters & { initialV: number } => {
  const base = CLUSTER_NEURON_PARAM_PRESETS[distribution.kind];
  return {
    a: roundParam(sampleUniform(base.a, distribution.jitter, random)),
    b: roundParam(sampleUniform(base.b, distribution.jitter, random)),
    c: roundParam(sampleUniform(base.c, distribution.jitter, random)),
    d: roundParam(sampleUniform(base.d, distribution.jitter, random)),
    threshold: roundParam(sampleThreshold(base.threshold, distribution.jitter, random)),
    initialV: roundParam(-70 + 10 * random()),
  };
};

export interface AppendNeuronClusterOptions {
  parentGroupId: string;
  clusterGroupId: string;
  label: string;
  distribution: NeuronClusterDistribution;
  count: number;
  /** 簇分组节点相对父组的存储坐标。 */
  position: Position;
  seed: number;
}

export type AppendNeuronClusterResult =
  | { ok: true; document: MatrixAgentDocument; neuronIds: string[] }
  | { ok: false; reason: string; issues?: MatrixValidationIssue[] };

const createClusterMemberId = (clusterGroupId: string, index: number): string =>
  `${clusterGroupId}-neuron-${index + 1}`;

const createClusterMemberLayoutPosition = (index: number): Position => ({
  x: 36 + (index % 5) * 48,
  y: 36 + Math.floor(index / 5) * 44,
});

/** 在 parentGroupId 下物化一个神经元簇：分组 + count 个采样神经元 + 局部网格布局。 */
export const appendNeuronCluster = (
  document: MatrixAgentDocument,
  options: AppendNeuronClusterOptions
): AppendNeuronClusterResult => {
  const { parentGroupId, clusterGroupId, label, distribution, count, position, seed } = options;

  if (!Number.isInteger(count) || count < CLUSTER_NEURON_COUNT_MIN || count > CLUSTER_NEURON_COUNT_MAX) {
    return {
      ok: false,
      reason: `簇神经元数量必须在 ${CLUSTER_NEURON_COUNT_MIN}-${CLUSTER_NEURON_COUNT_MAX} 之间（收到 ${count}）。`,
    };
  }
  if (
    !Number.isFinite(distribution.jitter) ||
    distribution.jitter < CLUSTER_JITTER_MIN ||
    distribution.jitter > CLUSTER_JITTER_MAX
  ) {
    return { ok: false, reason: `簇参数抖动比例必须在 [${CLUSTER_JITTER_MIN},${CLUSTER_JITTER_MAX}] 内。` };
  }
  const parentGroup = document.groups.find((group) => group.id === parentGroupId);
  if (!parentGroup) {
    return { ok: false, reason: `父分组 "${parentGroupId}" 不存在。` };
  }
  if (clusterGroupId === document.rootGroupId || document.groups.some((group) => group.id === clusterGroupId)) {
    return { ok: false, reason: `簇分组 id "${clusterGroupId}" 已被占用。` };
  }
  const existingIds = new Set(document.nodes.map((node) => node.id));
  for (let index = 0; index < count; index += 1) {
    const memberId = createClusterMemberId(clusterGroupId, index);
    if (existingIds.has(memberId)) {
      return { ok: false, reason: `簇成员 id "${memberId}" 与现有节点冲突。` };
    }
    existingIds.add(memberId);
  }

  const random = createSeededRandom(seed);
  const members: MatrixNeuronSpec[] = [];
  for (let index = 0; index < count; index += 1) {
    const sampled = sampleClusterNeuronParams(distribution, random);
    const { initialV, ...params } = sampled;
    members.push({
      id: createClusterMemberId(clusterGroupId, index),
      kind: 'neuron',
      params,
      initialState: { v: initialV },
    });
  }

  const size = document.nodes.length;
  const zeroRow = (length: number): number[] => Array.from({ length }, () => 0);
  const nextChem = document.chem.map((row) => [...row, ...zeroRow(count)]);
  const nextGap = document.gap.map((row) => [...row, ...zeroRow(count)]);
  for (let index = 0; index < count; index += 1) {
    nextChem.push(zeroRow(size + count));
    nextGap.push(zeroRow(size + count));
  }

  const clusterGroup: MatrixGroup = {
    id: clusterGroupId,
    label,
    children: members.map((member) => ({ scope: 'neuron' as const, nodeId: member.id })),
  };
  const layoutNodes = { ...(document.layout?.nodes ?? {}) };
  layoutNodes[clusterGroupId] = {
    position: { ...position },
    cluster: { kind: distribution.kind },
  };
  members.forEach((member, index) => {
    layoutNodes[member.id] = { position: createClusterMemberLayoutPosition(index) };
  });

  const nextDocument: MatrixAgentDocument = {
    ...document,
    nodes: [...document.nodes, ...members],
    chem: nextChem,
    gap: nextGap,
    groups: [
      ...document.groups.map((group) =>
        group.id === parentGroupId
          ? { ...group, children: [...group.children, { scope: 'group' as const, nodeId: clusterGroupId }] }
          : group
      ),
      clusterGroup,
    ],
    layout: { nodes: layoutNodes },
  };

  const issues = collectMatrixDocumentIssues(nextDocument);
  if (issues.length > 0) {
    return { ok: false, reason: `簇物化后文档校验失败：${issues[0].message}`, issues };
  }

  return { ok: true, document: nextDocument, neuronIds: members.map((member) => member.id) };
};

/** 分组的神经元叶子闭包（跳过信号节点，递归子分组，防环）。 */
export const collectGroupNeuronMemberIds = (
  document: MatrixAgentDocument,
  groupId: string
): string[] => {
  const groupsById = new Map(document.groups.map((group) => [group.id, group]));
  const nodeById = new Map(document.nodes.map((node) => [node.id, node]));
  const members: string[] = [];
  const visited = new Set<string>([groupId]);

  const walk = (currentGroupId: string): void => {
    const group = groupsById.get(currentGroupId);
    if (!group) {
      return;
    }
    for (const child of group.children) {
      if (child.scope === 'group') {
        if (!visited.has(child.nodeId)) {
          visited.add(child.nodeId);
          walk(child.nodeId);
        }
        continue;
      }
      const node = nodeById.get(child.nodeId);
      if (node && isNeuronNode(node)) {
        members.push(node.id);
      }
    }
  };

  walk(groupId);
  return members;
};

/** 从布局视图元数据读簇的 E/I 标识；非簇分组返回 null。 */
export const resolveClusterKindFromLayout = (
  document: MatrixAgentDocument,
  groupId: string
): NeuronClusterKind | null => document.layout?.nodes[groupId]?.cluster?.kind ?? null;

export interface ConnectNeuronClustersOptions {
  sourceGroupId: string;
  targetGroupId: string;
  /** 带符号权重：E 源传正值（兴奋），I 源传负值（抑制）。同组自连时对角保持 0。 */
  weight: number;
}

export type ConnectNeuronClustersResult =
  | { ok: true; document: MatrixAgentDocument; writtenCount: number }
  | { ok: false; reason: string; issues?: MatrixValidationIssue[] };

/**
 * 簇间全连接：把 weight 写入 source 成员闭包 × target 成员闭包的每个 chem 格
 * （同组自连跳过对角；已存在的条目被覆写为统一权重）。gap 矩阵不动。
 */
export const connectNeuronClustersFully = (
  document: MatrixAgentDocument,
  options: ConnectNeuronClustersOptions
): ConnectNeuronClustersResult => {
  const { sourceGroupId, targetGroupId, weight } = options;

  if (!Number.isFinite(weight) || weight === 0) {
    return { ok: false, reason: '全连接权重必须是非零有限数。' };
  }
  for (const groupId of [sourceGroupId, targetGroupId]) {
    if (!document.groups.some((group) => group.id === groupId)) {
      return { ok: false, reason: `分组 "${groupId}" 不存在。` };
    }
  }
  const sourceMembers = collectGroupNeuronMemberIds(document, sourceGroupId);
  const targetMembers = collectGroupNeuronMemberIds(document, targetGroupId);
  if (sourceMembers.length === 0 || targetMembers.length === 0) {
    return { ok: false, reason: '全连接要求两端分组都至少包含一个神经元。' };
  }

  const indexOf = new Map(document.nodes.map((node, index) => [node.id, index]));
  const nextChem = document.chem.map((row) => [...row]);
  let writtenCount = 0;
  for (const sourceId of sourceMembers) {
    const sourceIndex = indexOf.get(sourceId);
    if (sourceIndex === undefined) {
      continue;
    }
    for (const targetId of targetMembers) {
      if (sourceId === targetId) {
        continue;
      }
      const targetIndex = indexOf.get(targetId);
      if (targetIndex === undefined) {
        continue;
      }
      nextChem[sourceIndex][targetIndex] = weight;
      writtenCount += 1;
    }
  }

  const nextDocument: MatrixAgentDocument = { ...document, chem: nextChem };

  const issues = collectMatrixDocumentIssues(nextDocument);
  if (issues.length > 0) {
    return { ok: false, reason: `全连接后文档校验失败：${issues[0].message}`, issues };
  }

  return { ok: true, document: nextDocument, writtenCount };
};
