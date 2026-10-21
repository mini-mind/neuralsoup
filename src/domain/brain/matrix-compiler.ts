import {
  collectMatrixDocumentIssues,
  isInputNode,
  isNeuronNode,
  isOutputNode,
  type ChemMatrixParams,
  type MatrixAgentDocument,
  type MatrixAgentSummary,
  type MatrixNeuronSpec,
  type MatrixValidationIssue,
  type MatrixValidationIssueCode,
} from './matrix-document';
import { summarizeMatrixDocument } from './matrix-document';
import type { WorldRegistry } from './world-registry';

export type MatrixCompileIssue = MatrixValidationIssue;

export class MatrixValidationError extends Error {
  public readonly issues: MatrixCompileIssue[];

  constructor(issues: MatrixCompileIssue[]) {
    super(issues.map((issue) => issue.message).join(' | '));
    this.name = 'MatrixValidationError';
    this.issues = issues;
  }
}

export interface MatrixProgramNeuron {
  id: string;
  label: string;
  index: number;
  params: MatrixNeuronSpec['params'];
  initialState: {
    v: number;
    u: number;
  };
}

export interface MatrixProgramInputPort {
  id: string;
  nodeId: string;
  source: string;
  worldPort: string;
}

export interface MatrixProgramOutputPort {
  id: string;
  nodeId: string;
  target: string;
  normalizedTarget: string;
  worldPort: string;
  commandKind: string;
  decayPerSecond: number;
}

export interface MatrixProgram {
  document: MatrixAgentDocument;
  summary: MatrixAgentSummary;
  size: number;
  neuronIndexes: number[];
  chemParams: ChemMatrixParams;
  chem: Float64Array;
  gap: Float64Array;
  inputPortsByRow: Map<number, MatrixProgramInputPort>;
  outputPortsByCol: Map<number, MatrixProgramOutputPort>;
  nodeIds: string[];
}

/** registry 相关的 io 校验：source/target 必须能被 world registry 解析；输出 target 不得冲突。 */
const collectRegistryBindingIssues = (
  document: MatrixAgentDocument,
  registry: WorldRegistry
): MatrixCompileIssue[] => {
  const issues: MatrixCompileIssue[] = [];
  const targetToNodeId = new Map<string, string>();

  for (const node of document.nodes) {
    if (isInputNode(node)) {
      const binding = registry.resolveInputBinding(node.source);
      if (!binding) {
        issues.push({
          code: 'invalid-io-binding',
          message: `Input node "${node.id}" resolves to unsupported source "${node.source}".`,
        });
      }
    }
    if (isOutputNode(node)) {
      const binding = registry.resolveOutputBinding(node.target);
      if (!binding) {
        issues.push({
          code: 'invalid-io-binding',
          message: `Output node "${node.id}" resolves to unsupported target "${node.target}".`,
        });
        continue;
      }
      const existingNodeId = targetToNodeId.get(binding.target);
      if (existingNodeId && existingNodeId !== node.id) {
        issues.push({
          code: 'invalid-io-conflict',
          message: `Output nodes "${existingNodeId}" and "${node.id}" both resolve to action target "${binding.target}".`,
        });
        continue;
      }
      targetToNodeId.set(binding.target, node.id);
    }
  }

  return issues;
};

const mapCompileIssueCode = (code: MatrixValidationIssueCode): MatrixValidationIssueCode => code;

export const validateMatrixDocument = (
  document: MatrixAgentDocument,
  registry: WorldRegistry
): MatrixCompileIssue[] => {
  const structural = collectMatrixDocumentIssues(document);
  const registryIssues = collectRegistryBindingIssues(document, registry);
  return [
    ...structural,
    ...registryIssues.map((issue) => ({
      code: mapCompileIssueCode(issue.code),
      message: issue.message,
    })),
  ];
};

export const compileMatrixDocument = (
  document: MatrixAgentDocument,
  registry: WorldRegistry
): MatrixProgram => {
  const issues = validateMatrixDocument(document, registry);
  if (issues.length > 0) {
    throw new MatrixValidationError(issues);
  }

  const size = document.nodes.length;
  const flat = (matrix: number[][]): Float64Array => {
    const out = new Float64Array(size * size);
    for (let i = 0; i < size; i += 1) {
      for (let j = 0; j < size; j += 1) {
        out[i * size + j] = matrix[i][j];
      }
    }
    return out;
  };

  const neuronIndexes: number[] = [];
  const neurons: MatrixProgramNeuron[] = [];
  document.nodes.forEach((node, index) => {
    if (!isNeuronNode(node)) {
      return;
    }
    neuronIndexes.push(index);
    neurons.push({
      id: node.id,
      label: node.label ?? node.id,
      index,
      params: { ...node.params },
      initialState: {
        v: node.initialState.v,
        u: node.initialState.u ?? node.params.b * node.initialState.v,
      },
    });
  });

  const inputPortsByRow = new Map<number, MatrixProgramInputPort>();
  const outputPortsByCol = new Map<number, MatrixProgramOutputPort>();
  document.nodes.forEach((node, index) => {
    if (isInputNode(node)) {
      const binding = registry.resolveInputBinding(node.source);
      if (binding) {
        inputPortsByRow.set(index, {
          id: node.id,
          nodeId: node.id,
          source: binding.source,
          worldPort: binding.worldPort,
        });
      }
    }
    if (isOutputNode(node)) {
      const binding = registry.resolveOutputBinding(node.target);
      if (binding) {
        outputPortsByCol.set(index, {
          id: node.id,
          nodeId: node.id,
          target: binding.target,
          normalizedTarget: binding.target,
          worldPort: binding.worldPort,
          commandKind: binding.commandKind,
          decayPerSecond: node.decayPerSecond,
        });
      }
    }
  });

  return {
    document,
    summary: summarizeMatrixDocument(document),
    size,
    neuronIndexes,
    chemParams: { ...document.chemParams },
    chem: flat(document.chem),
    gap: flat(document.gap),
    inputPortsByRow,
    outputPortsByCol,
    nodeIds: document.nodes.map((node) => node.id),
  };
};
