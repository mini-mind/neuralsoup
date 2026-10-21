import { useCallback } from 'react';
import type { MatrixAgentDocument } from '../../domain/brain';
import {
  collectMatrixDocumentIssues,
  isInputNode,
  isOutputNode,
  withChemEntry,
  withGapPair,
} from '../../domain/brain';
import type { IzhikevichNeuronParameters } from '../../domain/brain/shared';
import type { MatrixLeafLinkRef } from '../editor/graph/agentGraphViewModel';
import type { GraphLinkUpdatePayload, GraphNodeUpdatePayload } from '../editor/graph/graphNodeUpdate';
import { GRAPH_SEMANTIC_CHANGE } from './graphDocumentChangePolicy';
import type { GraphDocumentChangeOptions } from './useSNNTopologyState';

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const PARAM_KEYS: Array<keyof IzhikevichNeuronParameters> = ['a', 'b', 'c', 'd', 'threshold'];

interface UseGraphEntityDetailCommandsOptions {
  graphStructureEditable: boolean;
  setDocument: (
    updater: (current: MatrixAgentDocument) => MatrixAgentDocument,
    options?: GraphDocumentChangeOptions
  ) => void;
  /** 视图模型提供的 linkId → 矩阵坐标反查表（chem 有向格 / gap 对称对）。 */
  resolveLeafLink: (linkId: string) => MatrixLeafLinkRef | null;
}

/** 把信号节点 id 重命名同步到 nodes、分组 children 与布局键（矩阵按位置引用，无需改写）。 */
const withRenamedNodeId = (
  document: MatrixAgentDocument,
  oldNodeId: string,
  newNodeId: string
): MatrixAgentDocument => ({
  ...document,
  nodes: document.nodes.map((node) => (node.id === oldNodeId ? { ...node, id: newNodeId } : node)),
  groups: document.groups.map((group) => ({
    ...group,
    children: group.children.map((child) =>
      child.nodeId === oldNodeId ? { ...child, nodeId: newNodeId } : child
    ),
  })),
  layout: document.layout
    ? {
        nodes: Object.fromEntries(
          Object.entries(document.layout.nodes).map(([layoutNodeId, state]) => [
            layoutNodeId === oldNodeId ? newNodeId : layoutNodeId,
            state,
          ])
        ),
      }
    : undefined,
});

const normalizeInitialState = (
  initialState: GraphNodeUpdatePayload['initialState']
): { v: number; u?: number } | undefined => {
  if (!initialState || !isFiniteNumber(initialState.v)) {
    return undefined;
  }

  return {
    v: initialState.v,
    ...(isFiniteNumber(initialState.u) ? { u: initialState.u } : {}),
  };
};

const normalizeParams = (
  current: IzhikevichNeuronParameters,
  patch: GraphNodeUpdatePayload['params']
): IzhikevichNeuronParameters => {
  if (!patch) {
    return current;
  }

  const next = { ...current };
  for (const key of PARAM_KEYS) {
    const value = patch[key];
    if (isFiniteNumber(value)) {
      next[key] = value;
    }
  }
  return next;
};

export const useGraphEntityDetailCommands = ({
  graphStructureEditable,
  setDocument,
  resolveLeafLink,
}: UseGraphEntityDetailCommandsOptions) => {
  const updateNodeLabelAndParams = useCallback(
    (nodeId: string, payload: GraphNodeUpdatePayload) => {
      if (!graphStructureEditable) {
        return;
      }

      setDocument((current) => {
        if (collectMatrixDocumentIssues(current).length > 0) {
          return current;
        }

        // 分组与节点共用 id 命名空间；分组命中时只改 label。
        const targetGroup = current.groups.find((group) => group.id === nodeId) ?? null;
        const nodeIndex = current.nodes.findIndex((node) => node.id === nodeId);
        if (!targetGroup && nodeIndex < 0) {
          return current;
        }

        if (targetGroup) {
          return {
            ...current,
            groups: current.groups.map((group) =>
              group.id === nodeId ? { ...group, label: payload.label ?? group.label } : group
            ),
          };
        }

        const targetNode = current.nodes[nodeIndex]!;
        const requestedLabel = payload.label?.trim();
        const candidateNodeId =
          isNonEmptyString(requestedLabel) && requestedLabel !== nodeId && targetNode.kind !== 'neuron'
            ? requestedLabel
            : nodeId;
        // 重命名的目标 id 不能与现有节点/分组冲突。
        const nodeIdAvailable =
          candidateNodeId === nodeId ||
          (!current.nodes.some((node) => node.id === candidateNodeId) &&
            !current.groups.some((group) => group.id === candidateNodeId));
        const requestedNodeId = nodeIdAvailable ? candidateNodeId : nodeId;

        if (targetNode.kind === 'input') {
          // 信号节点的"标签"即节点 id；重命名改写 id 本体，展示名跟随 id。
          let nextDocument: MatrixAgentDocument = {
            ...current,
            nodes: current.nodes.map((node) =>
              isInputNode(node) && node.id === nodeId
                ? {
                    ...node,
                    source: payload.source?.trim() || node.source,
                    ...(requestedNodeId !== nodeId ? { label: undefined } : {}),
                  }
                : node
            ),
          };
          if (requestedNodeId !== nodeId) {
            nextDocument = withRenamedNodeId(nextDocument, nodeId, requestedNodeId);
          }
          return nextDocument;
        }

        if (targetNode.kind === 'output') {
          let nextDocument: MatrixAgentDocument = {
            ...current,
            nodes: current.nodes.map((node) =>
              isOutputNode(node) && node.id === nodeId
                ? {
                    ...node,
                    target: payload.target?.trim() || node.target,
                    decayPerSecond:
                      isFiniteNumber(payload.decayPerSecond) && payload.decayPerSecond >= 0
                        ? payload.decayPerSecond
                        : node.decayPerSecond,
                    ...(requestedNodeId !== nodeId ? { label: undefined } : {}),
                  }
                : node
            ),
          };
          if (requestedNodeId !== nodeId) {
            nextDocument = withRenamedNodeId(nextDocument, nodeId, requestedNodeId);
          }
          return nextDocument;
        }

        // 神经元：label 展示名 + params 直接改写（不再有 model 目录与 overrides 两层）。
        const nextParams = normalizeParams(targetNode.params, payload.params);
        const nextInitialState = normalizeInitialState(payload.initialState);

        return {
          ...current,
          nodes: current.nodes.map((node) =>
            node.id === nodeId
              ? {
                  ...node,
                  label: payload.label ?? node.label,
                  params: nextParams,
                  ...(nextInitialState ? { initialState: nextInitialState } : {}),
                }
              : node
          ),
        };
      }, GRAPH_SEMANTIC_CHANGE);
    },
    [graphStructureEditable, setDocument]
  );

  const writeLeafLink = useCallback(
    (current: MatrixAgentDocument, leafLink: MatrixLeafLinkRef, payload: GraphLinkUpdatePayload): MatrixAgentDocument => {
      const sourceIndex = current.nodes.findIndex((node) => node.id === leafLink.sourceNodeId);
      const targetIndex = current.nodes.findIndex((node) => node.id === leafLink.targetNodeId);
      if (sourceIndex < 0 || targetIndex < 0) {
        return current;
      }

      const targetKind = payload.kind ?? leafLink.kind;
      const weight = isFiniteNumber(payload.weight) ? payload.weight : leafLink.weight;

      if (targetKind === 'gap') {
        // gap 只允许神经元↔神经元；不合法时保持原样。
        const sourceNode = current.nodes[sourceIndex]!;
        const targetNode = current.nodes[targetIndex]!;
        if (sourceNode.kind !== 'neuron' || targetNode.kind !== 'neuron') {
          return current;
        }
        let next = withChemEntry(current, sourceIndex, targetIndex, 0);
        next = withGapPair(next, sourceIndex, targetIndex, weight);
        return next;
      }

      if (leafLink.kind === 'gap') {
        // gap→chem 显式切换：清掉对称对再写有向格。
        let next = withGapPair(current, sourceIndex, targetIndex, 0);
        next = withChemEntry(next, sourceIndex, targetIndex, weight);
        return next;
      }

      // chem→chem 只写单格；同节点对上并存的电突触不受影响。
      return withChemEntry(current, sourceIndex, targetIndex, weight);
    },
    []
  );

  const updateLinkWeight = useCallback(
    (linkId: string, payloadOrWeight: number | GraphLinkUpdatePayload) => {
      if (!graphStructureEditable) {
        return;
      }

      const payload: GraphLinkUpdatePayload =
        typeof payloadOrWeight === 'number' ? { weight: payloadOrWeight } : payloadOrWeight;
      const leafLink = resolveLeafLink(linkId);
      if (!leafLink) {
        return;
      }

      setDocument((current) => {
        if (collectMatrixDocumentIssues(current).length > 0) {
          return current;
        }

        return writeLeafLink(current, leafLink, payload);
      }, GRAPH_SEMANTIC_CHANGE);
    },
    [graphStructureEditable, resolveLeafLink, setDocument, writeLeafLink]
  );

  const updateAggregateLinks = useCallback(
    (linkIds: string[], payload: GraphLinkUpdatePayload) => {
      if (!graphStructureEditable || linkIds.length === 0) {
        return;
      }

      const uniqueLinkIds = [...new Set(linkIds)];
      const leafLinks = uniqueLinkIds
        .map((linkId) => resolveLeafLink(linkId))
        .filter((leafLink): leafLink is MatrixLeafLinkRef => leafLink != null);
      if (leafLinks.length !== uniqueLinkIds.length) {
        return;
      }

      setDocument((current) => {
        if (collectMatrixDocumentIssues(current).length > 0) {
          return current;
        }

        if (payload.kind === 'gap') {
          const allEndpointsAreNeurons = leafLinks.every((leafLink) => {
            const sourceNode = current.nodes.find((node) => node.id === leafLink.sourceNodeId);
            const targetNode = current.nodes.find((node) => node.id === leafLink.targetNodeId);
            return sourceNode?.kind === 'neuron' && targetNode?.kind === 'neuron';
          });
          if (!allEndpointsAreNeurons) {
            return current;
          }
        }

        let next = current;
        for (const leafLink of leafLinks) {
          next = writeLeafLink(next, leafLink, payload);
        }
        return next;
      }, GRAPH_SEMANTIC_CHANGE);
    },
    [graphStructureEditable, resolveLeafLink, setDocument, writeLeafLink]
  );

  return {
    updateNodeLabelAndParams,
    updateLinkWeight,
    updateAggregateLinks,
  };
};
