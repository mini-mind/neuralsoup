import { useMemo } from 'react';
import type { MatrixAgentDocument, MatrixAgentSummary } from '../../../domain/brain';
import type { AgentDraftStatus, AgentRuntimeStatus } from '../../../types/agentRuntime';
import type { GraphCanvasViewport } from '../../hooks/useSNNTopologyState';

interface UseGraphTopologyDiagnosticsModelOptions {
  document: MatrixAgentDocument;
  visionCells: number;
  installedSummary: MatrixAgentSummary;
  runtimeStatus: AgentRuntimeStatus;
  draftStatus: AgentDraftStatus;
  nodeCount: number;
  connectionCount: number;
  selectedCount: number;
  selectedNodeId: string | null;
  selectedLinkId: string | null;
  nodeCentersSummary: string;
  nodeViewPositionsSummary: string;
  currentScope: 'root' | 'child';
  canvasViewport: GraphCanvasViewport;
  canvasScale: number;
}

export const useGraphTopologyDiagnosticsModel = ({
  document: _document,
  visionCells,
  installedSummary: _installedSummary,
  runtimeStatus,
  draftStatus,
  nodeCount,
  connectionCount,
  selectedCount,
  selectedNodeId,
  selectedLinkId,
  nodeCentersSummary,
  nodeViewPositionsSummary,
  currentScope,
  canvasViewport,
  canvasScale,
}: UseGraphTopologyDiagnosticsModelOptions) => {
  void _document;
  void _installedSummary;
  const canonicalSummary = useMemo(() => draftStatus.summary, [draftStatus.summary]);
  const canonicalValidationCount = useMemo(() => draftStatus.issues.length, [draftStatus.issues.length]);

  return {
    visionCells,
    canonicalSummary,
    canonicalValidationCount,
    draftStatus,
    runtimeStatus,
    nodeCount,
    connectionCount,
    selectedCount,
    selectedNodeId,
    selectedLinkId,
    nodeCentersSummary,
    nodeViewPositionsSummary,
    currentScope,
    canvasViewport,
    canvasScale,
  };
};
