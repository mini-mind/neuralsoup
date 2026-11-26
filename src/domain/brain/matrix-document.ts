import type { IzhikevichNeuronParameters, Position } from './shared';

/**
 * 矩阵式 Agent 文档：仓库唯一持久化真源。
 * 连接不再用逐条 JSON 列表表达，而是两张 n×n 矩阵（n = nodes.length，行列序即节点序）：
 * - chem：有向化学突触矩阵，chem[i][j] = 权重，0 = 无连接；权重符号选逆转电位（正=兴奋 eExc，负=抑制 eInh）。
 * - gap：对称电突触矩阵，gap[i][j] = gap[j][i] = 电导强度，0 = 无连接；只允许神经元↔神经元。
 * 输入/输出信号节点也占矩阵行列：信号→神经元的 chem 条目就是输入增益（替代旧 BodyIR 的 scale），
 * 神经元→输出信号的 chem 条目就是静态读出权重（突触后膜电位差式动力学不用于读出行）。
 */

export const MATRIX_AGENT_SCHEMA = 'neuralsoup.matrix-agent';
export const MATRIX_AGENT_FORMAT_VERSION = 1;

export interface AgentMetadata {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface MatrixNeuronSpec {
  id: string;
  kind: 'neuron';
  label?: string;
  params: IzhikevichNeuronParameters;
  initialState: {
    v: number;
    u?: number;
  };
}

export interface MatrixInputSpec {
  id: string;
  kind: 'input';
  label?: string;
  source: string;
}

export interface MatrixOutputSpec {
  id: string;
  kind: 'output';
  label?: string;
  target: string;
  decayPerSecond: number;
}

export type MatrixNode = MatrixNeuronSpec | MatrixInputSpec | MatrixOutputSpec;

/** 化学突触的矩阵级动力学参数；单连接不再各自携带参数。 */
export interface ChemMatrixParams {
  tauRiseMs: number;
  tauDecayMs: number;
  delayMs: number;
  eExc: number;
  eInh: number;
}

export type MatrixGroupChildScope = 'neuron' | 'signal' | 'group';

export interface MatrixGroupChildRef {
  scope: MatrixGroupChildScope;
  nodeId: string;
}

export interface MatrixGroup {
  id: string;
  label?: string;
  children: MatrixGroupChildRef[];
}

/**
 * 簇（cluster）是纯视图层概念：一组已物化为普通神经元的分组 + E/I 展示标识。
 * 簇不改变矩阵语义，Python 引擎可完全忽略 layout；E/I 只决定画布徽标与建链时的默认权重符号。
 */
export type NeuronClusterKind = 'E' | 'I';

export interface CanvasLayoutClusterState {
  kind: NeuronClusterKind;
}

export interface CanvasLayoutNodeState {
  position?: Position;
  collapsed?: boolean;
  cluster?: CanvasLayoutClusterState;
}

export interface CanvasLayout {
  nodes: Record<string, CanvasLayoutNodeState>;
}

export interface MatrixAgentDocument {
  schema: typeof MATRIX_AGENT_SCHEMA;
  formatVersion: typeof MATRIX_AGENT_FORMAT_VERSION;
  metadata: AgentMetadata;
  nodes: MatrixNode[];
  chem: number[][];
  gap: number[][];
  chemParams: ChemMatrixParams;
  groups: MatrixGroup[];
  rootGroupId: string;
  layout?: CanvasLayout;
}

export interface MatrixAgentSummary {
  inputSignalCount: number;
  outputSignalCount: number;
  neuronCount: number;
  connectionCount: number;
  chemEdgeCount: number;
  gapEdgeCount: number;
}

export type MatrixValidationIssueCode =
  | 'duplicate-node-id'
  | 'missing-root-group'
  | 'missing-node'
  | 'invalid-group-structure'
  | 'invalid-matrix-shape'
  | 'invalid-matrix-entry'
  | 'invalid-gap-entry'
  | 'invalid-io-binding'
  | 'invalid-io-conflict'
  | 'invalid-node-parameters'
  | 'invalid-chem-parameters';

export interface MatrixValidationIssue {
  code: MatrixValidationIssueCode;
  message: string;
}

export const createSquareMatrix = (size: number): number[][] =>
  Array.from({ length: size }, () => Array.from({ length: size }, () => 0));

/** 追加一个节点：两张矩阵各扩一行一列（全零）。返回新矩阵副本。 */
export const appendMatrixRowCol = (matrix: number[][], defaultValue = 0): number[][] => {
  const size = matrix.length;
  const next = matrix.map((row) => [...row, defaultValue]);
  next.push(Array.from({ length: size + 1 }, () => defaultValue));
  return next;
};

/** 删除第 index 个节点对应的行列。返回新矩阵副本。 */
export const removeMatrixIndex = (matrix: number[][], index: number): number[][] => {
  if (index < 0 || index >= matrix.length) {
    return matrix.map((row) => [...row]);
  }
  const next = matrix
    .filter((_, rowIndex) => rowIndex !== index)
    .map((row) => row.filter((_, colIndex) => colIndex !== index));
  return next;
};

const cloneMatrix = (matrix: number[][]): number[][] => matrix.map((row) => [...row]);

export const cloneMatrixAgentDocument = (document: MatrixAgentDocument): MatrixAgentDocument => ({
  ...document,
  metadata: { ...document.metadata },
  nodes: document.nodes.map((node) => ({ ...node })),
  chem: cloneMatrix(document.chem),
  gap: cloneMatrix(document.gap),
  chemParams: { ...document.chemParams },
  groups: document.groups.map((group) => ({ ...group, children: group.children.map((child) => ({ ...child })) })),
  layout: document.layout
    ? {
        nodes: Object.fromEntries(
          Object.entries(document.layout.nodes).map(([nodeId, state]) => [
            nodeId,
            {
              ...state,
              cluster: state.cluster ? { ...state.cluster } : undefined,
            },
          ])
        ),
      }
    : undefined,
});

export const isNeuronNode = (node: MatrixNode): node is MatrixNeuronSpec => node.kind === 'neuron';
export const isInputNode = (node: MatrixNode): node is MatrixInputSpec => node.kind === 'input';
export const isOutputNode = (node: MatrixNode): node is MatrixOutputSpec => node.kind === 'output';

export const countNonZeroEntries = (matrix: number[][]): number => {
  let count = 0;
  for (const row of matrix) {
    for (const value of row) {
      if (value !== 0) {
        count += 1;
      }
    }
  }
  return count;
};

export const summarizeMatrixDocument = (document: MatrixAgentDocument): MatrixAgentSummary => ({
  inputSignalCount: document.nodes.filter(isInputNode).length,
  outputSignalCount: document.nodes.filter(isOutputNode).length,
  neuronCount: document.nodes.filter(isNeuronNode).length,
  connectionCount: countNonZeroEntries(document.chem) + countNonZeroEntries(document.gap),
  chemEdgeCount: countNonZeroEntries(document.chem),
  gapEdgeCount: countNonZeroEntries(document.gap),
});

export const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export const resolveNodeKindScope = (node: MatrixNode): Exclude<MatrixGroupChildScope, 'group'> => {
  if (isNeuronNode(node)) {
    return 'neuron';
  }
  return 'signal';
};

/**
 * 结构校验（不依赖 world registry）：矩阵形状/条目合法性 + 分组树完整性。
 * registry 相关的 io 绑定解析在 matrix-compiler.validateMatrixDocument 里补齐。
 */
export const collectMatrixDocumentIssues = (document: MatrixAgentDocument): MatrixValidationIssue[] => {
  const issues: MatrixValidationIssue[] = [];
  const size = document.nodes.length;
  const nodeIds = new Set<string>();

  for (const node of document.nodes) {
    if (!node.id || nodeIds.has(node.id)) {
      issues.push({
        code: 'duplicate-node-id',
        message: node.id
          ? `Matrix node id "${node.id}" is duplicated.`
          : 'Matrix node id must be a non-empty string.',
      });
      continue;
    }
    nodeIds.add(node.id);
  }

  for (const [matrixName, matrix] of [['chem', document.chem], ['gap', document.gap]] as const) {
    if (!Array.isArray(matrix) || matrix.length !== size) {
      issues.push({
        code: 'invalid-matrix-shape',
        message: `Matrix "${matrixName}" must be a ${size}x${size} array to match nodes.`,
      });
      continue;
    }
    for (let i = 0; i < matrix.length; i += 1) {
      const row = matrix[i];
      if (!Array.isArray(row) || row.length !== size) {
        issues.push({
          code: 'invalid-matrix-shape',
          message: `Matrix "${matrixName}" row ${i} must have ${size} entries.`,
        });
        continue;
      }
      for (let j = 0; j < row.length; j += 1) {
        if (!isFiniteNumber(row[j])) {
          issues.push({
            code: 'invalid-matrix-entry',
            message: `Matrix "${matrixName}"[${i}][${j}] must be a finite number.`,
          });
        }
      }
    }
  }

  if (issues.some((issue) => issue.code === 'invalid-matrix-shape' || issue.code === 'invalid-matrix-entry')) {
    return issues;
  }

  const nodeIndexById = new Map(document.nodes.map((node, index) => [node.id, index]));

  for (let i = 0; i < size; i += 1) {
    if (document.chem[i][i] !== 0) {
      issues.push({
        code: 'invalid-matrix-entry',
        message: `Chem matrix diagonal must be zero (node "${document.nodes[i].id}" cannot synapse onto itself).`,
      });
    }
    if (isOutputNode(document.nodes[i]) && document.chem[i].some((value) => value !== 0)) {
      issues.push({
        code: 'invalid-matrix-entry',
        message: `Output node "${document.nodes[i].id}" is a sink and cannot be a chemical source.`,
      });
    }
    if (document.gap[i][i] !== 0) {
      issues.push({
        code: 'invalid-gap-entry',
        message: `Gap matrix diagonal must be zero (node "${document.nodes[i].id}").`,
      });
    }
    for (let j = 0; j < size; j += 1) {
      if (isInputNode(document.nodes[j]) && document.chem[i][j] !== 0) {
        issues.push({
          code: 'invalid-matrix-entry',
          message: `Input node "${document.nodes[j].id}" is a source and cannot receive chemical synapses.`,
        });
      }
      if (isInputNode(document.nodes[i]) && isOutputNode(document.nodes[j]) && document.chem[i][j] !== 0) {
        issues.push({
          code: 'invalid-matrix-entry',
          message: `Chem matrix entry [${i}][${j}] cannot connect input "${document.nodes[i].id}" directly to output "${document.nodes[j].id}".`,
        });
      }
      if (i < j && document.gap[i][j] !== document.gap[j][i]) {
        issues.push({
          code: 'invalid-gap-entry',
          message: `Gap matrix must be symmetric: [${i}][${j}]=${document.gap[i][j]} vs [${j}][${i}]=${document.gap[j][i]}.`,
        });
      }
      if (document.gap[i][j] !== 0 && !(isNeuronNode(document.nodes[i]) && isNeuronNode(document.nodes[j]))) {
        issues.push({
          code: 'invalid-gap-entry',
          message: `Gap junctions are neuron-only: entry [${i}][${j}] involves "${document.nodes[i].id}" / "${document.nodes[j].id}".`,
        });
      }
    }
  }

  if (!isFiniteNumber(document.chemParams.tauRiseMs) || document.chemParams.tauRiseMs <= 0) {
    issues.push({
      code: 'invalid-chem-parameters',
      message: 'chemParams.tauRiseMs must be a finite number > 0.',
    });
  }
  if (!isFiniteNumber(document.chemParams.tauDecayMs) || document.chemParams.tauDecayMs <= 0) {
    issues.push({
      code: 'invalid-chem-parameters',
      message: 'chemParams.tauDecayMs must be a finite number > 0.',
    });
  }
  if (!isFiniteNumber(document.chemParams.delayMs) || document.chemParams.delayMs < 0) {
    issues.push({
      code: 'invalid-chem-parameters',
      message: 'chemParams.delayMs must be a finite number >= 0.',
    });
  }
  if (!isFiniteNumber(document.chemParams.eExc) || !isFiniteNumber(document.chemParams.eInh)) {
    issues.push({
      code: 'invalid-chem-parameters',
      message: 'chemParams.eExc/eInh must be finite numbers.',
    });
  }

  for (const node of document.nodes) {
    if (isNeuronNode(node)) {
      const paramKeys: (keyof IzhikevichNeuronParameters)[] = ['a', 'b', 'c', 'd', 'threshold'];
      for (const key of paramKeys) {
        if (!isFiniteNumber(node.params[key])) {
          issues.push({
            code: 'invalid-node-parameters',
            message: `Neuron "${node.id}" has non-finite parameter "${key}".`,
          });
        }
      }
      if (!isFiniteNumber(node.initialState.v)) {
        issues.push({
          code: 'invalid-node-parameters',
          message: `Neuron "${node.id}" has non-finite initialState.v.`,
        });
      }
      if (node.initialState.u !== undefined && !isFiniteNumber(node.initialState.u)) {
        issues.push({
          code: 'invalid-node-parameters',
          message: `Neuron "${node.id}" has non-finite initialState.u.`,
        });
      }
    }
    if (isInputNode(node) && !node.source.trim()) {
      issues.push({
        code: 'invalid-io-binding',
        message: `Input node "${node.id}" has an empty source.`,
      });
    }
    if (isOutputNode(node)) {
      if (!node.target.trim()) {
        issues.push({
          code: 'invalid-io-binding',
          message: `Output node "${node.id}" has an empty target.`,
        });
      }
      if (!isFiniteNumber(node.decayPerSecond) || node.decayPerSecond < 0) {
        issues.push({
          code: 'invalid-node-parameters',
          message: `Output node "${node.id}" decayPerSecond must be a finite number >= 0.`,
        });
      }
    }
  }

  issues.push(...collectGroupIssues(document, nodeIndexById));

  return issues;
};

const collectGroupIssues = (
  document: MatrixAgentDocument,
  nodeIndexById: Map<string, number>
): MatrixValidationIssue[] => {
  const issues: MatrixValidationIssue[] = [];
  const groupIds = new Set<string>();
  const neuronOwners = new Map<string, string[]>();
  const signalOwners = new Map<string, string[]>();
  const groupOwners = new Map<string, string[]>();

  for (const group of document.groups) {
    if (groupIds.has(group.id)) {
      issues.push({
        code: 'duplicate-node-id',
        message: `Group id "${group.id}" is duplicated.`,
      });
      continue;
    }
    groupIds.add(group.id);
  }

  for (const group of document.groups) {
    for (const child of group.children) {
      if (child.scope === 'group') {
        if (!groupIds.has(child.nodeId)) {
          issues.push({
            code: 'missing-node',
            message: `Group "${group.id}" references missing child group "${child.nodeId}".`,
          });
          continue;
        }
        const owners = groupOwners.get(child.nodeId) ?? [];
        owners.push(group.id);
        groupOwners.set(child.nodeId, owners);
        continue;
      }

      const index = nodeIndexById.get(child.nodeId);
      if (index === undefined) {
        issues.push({
          code: 'missing-node',
          message: `Group "${group.id}" references missing node "${child.nodeId}".`,
        });
        continue;
      }

      const actualScope = resolveNodeKindScope(document.nodes[index]);
      if (actualScope !== child.scope) {
        issues.push({
          code: 'invalid-group-structure',
          message: `Group "${group.id}" child "${child.nodeId}" declares scope "${child.scope}" but the node kind resolves to "${actualScope}".`,
        });
        continue;
      }

      const owners = (actualScope === 'neuron' ? neuronOwners : signalOwners).get(child.nodeId) ?? [];
      owners.push(group.id);
      (actualScope === 'neuron' ? neuronOwners : signalOwners).set(child.nodeId, owners);
    }
  }

  for (const [nodeId, index] of nodeIndexById) {
    if (!isNeuronNode(document.nodes[index])) {
      continue;
    }
    const owners = neuronOwners.get(nodeId) ?? [];
    if (owners.length === 0) {
      issues.push({
        code: 'invalid-group-structure',
        message: `Neuron "${nodeId}" is not attached to any group.`,
      });
      continue;
    }
    if (owners.length > 1) {
      issues.push({
        code: 'invalid-group-structure',
        message: `Neuron "${nodeId}" is attached to multiple groups: ${owners.join(', ')}.`,
      });
    }
  }

  for (const [nodeId, index] of nodeIndexById) {
    if (isNeuronNode(document.nodes[index])) {
      continue;
    }
    const owners = signalOwners.get(nodeId) ?? [];
    if (owners.length > 1) {
      issues.push({
        code: 'invalid-group-structure',
        message: `Signal "${nodeId}" is attached to multiple groups: ${owners.join(', ')}.`,
      });
    }
  }

  for (const groupId of groupIds) {
    if (groupId === document.rootGroupId) {
      const owners = groupOwners.get(groupId) ?? [];
      if (owners.length > 0) {
        issues.push({
          code: 'invalid-group-structure',
          message: `Root group "${groupId}" cannot be nested under another group.`,
        });
      }
      continue;
    }

    const owners = groupOwners.get(groupId) ?? [];
    if (owners.length === 0) {
      issues.push({
        code: 'invalid-group-structure',
        message: `Group "${groupId}" is not attached to any parent group.`,
      });
      continue;
    }
    if (owners.length > 1) {
      issues.push({
        code: 'invalid-group-structure',
        message: `Group "${groupId}" is attached to multiple parent groups: ${owners.join(', ')}.`,
      });
    }
  }

  if (!groupIds.has(document.rootGroupId)) {
    issues.push({
      code: 'missing-root-group',
      message: `Root group "${document.rootGroupId}" is missing.`,
    });
  }

  const groupsById = new Map(document.groups.map((group) => [group.id, group]));
  const visitState = new Map<string, 'visiting' | 'visited'>();

  const visitGroup = (groupId: string, path: string[]): void => {
    const state = visitState.get(groupId);
    if (state === 'visiting') {
      issues.push({
        code: 'invalid-group-structure',
        message: `Group cycle detected: ${[...path, groupId].join(' -> ')}.`,
      });
      return;
    }
    if (state === 'visited') {
      return;
    }

    const group = groupsById.get(groupId);
    if (!group) {
      return;
    }

    visitState.set(groupId, 'visiting');
    for (const child of group.children) {
      if (child.scope === 'group') {
        visitGroup(child.nodeId, [...path, groupId]);
      }
    }
    visitState.set(groupId, 'visited');
  };

  if (groupIds.has(document.rootGroupId)) {
    visitGroup(document.rootGroupId, []);
  }

  for (const groupId of groupIds) {
    if (!visitState.has(groupId)) {
      issues.push({
        code: 'invalid-group-structure',
        message: `Group "${groupId}" is unreachable from root group "${document.rootGroupId}".`,
      });
    }
  }

  return issues;
};

export const resolveMatrixNodeIndexesByKind = (document: MatrixAgentDocument): {
  neuronIndexes: number[];
  inputIndexes: number[];
  outputIndexes: number[];
} => {
  const neuronIndexes: number[] = [];
  const inputIndexes: number[] = [];
  const outputIndexes: number[] = [];
  document.nodes.forEach((node, index) => {
    if (isNeuronNode(node)) {
      neuronIndexes.push(index);
    } else if (isInputNode(node)) {
      inputIndexes.push(index);
    } else {
      outputIndexes.push(index);
    }
  });
  return { neuronIndexes, inputIndexes, outputIndexes };
};
