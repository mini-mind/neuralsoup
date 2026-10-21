import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MatrixAgentDocument, WorldRegistry } from '../../domain/brain';
import { summarizeMatrixDocument, validateMatrixDocument } from '../../domain/brain';
import type { HostRuntimeProfile } from '../../host';
import type { AgentDraftStatus } from '../../types/agentRuntime';
import type { AgentParameters } from '../editor/types';
import type { GraphDocumentChangeOptions } from './useSNNTopologyState';
import {
  GRAPH_SEMANTIC_CHANGE,
} from './graphDocumentChangePolicy';

const VISION_SOURCE_PATTERN = /^vision\.([RGB])\.(\d+)$/;

const areAgentParametersEqual = (left: AgentParameters, right: AgentParameters): boolean => {
  return (
    left.visionCells === right.visionCells &&
    left.visionRange === right.visionRange &&
    left.visionAngle === right.visionAngle
  );
};

const normalizeDocumentForCompare = (document: MatrixAgentDocument): MatrixAgentDocument => ({
  ...document,
  metadata: {
    ...document.metadata,
    updatedAt: '',
  },
});

const areDocumentsEquivalent = (left: MatrixAgentDocument, right: MatrixAgentDocument): boolean =>
  JSON.stringify(normalizeDocumentForCompare(left)) === JSON.stringify(normalizeDocumentForCompare(right));

const createAgentDraftStatus = (
  document: MatrixAgentDocument,
  worldRegistry: WorldRegistry
): AgentDraftStatus => {
  const summary = summarizeMatrixDocument(document);
  // validateMatrixDocument 已包含结构校验；不要与 collectMatrixDocumentIssues 叠加（会重复计数）。
  const allIssues = validateMatrixDocument(document, worldRegistry);

  if (allIssues.length > 0) {
    return {
      state: 'invalid',
      issues: allIssues,
      message: allIssues.map((issue) => issue.message).join(' | '),
      summary,
    };
  }

  return {
    state: 'structurally-valid',
    issues: [],
    message: null,
    summary,
  };
};

/** 视觉细胞数从输入信号的 vision.[RGB].n source 推导；无信号时回落到当前设置值。 */
const deriveProjectedVisionCellCountFromDocument = (
  document: MatrixAgentDocument,
  fallback: number
): number => {
  let maxVisionCellIndex = -1;

  for (const node of document.nodes) {
    if (node.kind !== 'input') {
      continue;
    }

    const match = node.source.match(VISION_SOURCE_PATTERN);
    const cellIndex = match ? Number.parseInt(match[2] ?? '-1', 10) : Number.NaN;
    if (Number.isFinite(cellIndex) && cellIndex >= 0) {
      maxVisionCellIndex = Math.max(maxVisionCellIndex, cellIndex);
    }
  }

  return maxVisionCellIndex >= 0 ? maxVisionCellIndex + 1 : fallback;
};

const deriveAgentParametersFromDocument = (
  document: MatrixAgentDocument,
  currentParameters: AgentParameters
): AgentParameters => ({
  ...currentParameters,
  visionCells: deriveProjectedVisionCellCountFromDocument(document, currentParameters.visionCells),
});

interface UseAgentWorkspaceCoordinatorOptions {
  initialAgentDocument: MatrixAgentDocument;
  defaultAgentParameters: AgentParameters;
  worldRegistry: WorldRegistry;
  hostProfile: HostRuntimeProfile;
  onRuntimeInstallRequest: (document: MatrixAgentDocument) => void;
  onPersistActiveBrainAgent: (document: MatrixAgentDocument, updatedAt: string) => void;
}

export const useAgentWorkspaceCoordinator = ({
  initialAgentDocument,
  defaultAgentParameters,
  worldRegistry,
  hostProfile,
  onRuntimeInstallRequest,
  onPersistActiveBrainAgent,
}: UseAgentWorkspaceCoordinatorOptions) => {
  const [currentAgentDocument, setCurrentAgentDocument] =
    useState<MatrixAgentDocument>(initialAgentDocument);
  const [draftAgentDocument, setDraftAgentDocument] =
    useState<MatrixAgentDocument>(initialAgentDocument);
  const [draftGraphStatusOverride, setDraftGraphStatusOverride] =
    useState<AgentDraftStatus | null>(null);
  const [agentParameters, setAgentParameters] =
    useState<AgentParameters>(defaultAgentParameters);
  const [draftAgentParameters, setDraftAgentParameters] =
    useState<AgentParameters>(defaultAgentParameters);
  const draftAgentDocumentRef = useRef(draftAgentDocument);
  const currentAgentDocumentRef = useRef(currentAgentDocument);
  const agentParametersRef = useRef(agentParameters);

  const draftProjectedVisionCellCount = draftAgentParameters.visionCells;
  const agentDraftStatus = useMemo<AgentDraftStatus>(
    () => draftGraphStatusOverride ?? createAgentDraftStatus(draftAgentDocument, worldRegistry),
    [draftAgentDocument, draftGraphStatusOverride, worldRegistry]
  );
  const hasUnsavedDraftChanges = !areDocumentsEquivalent(
    currentAgentDocument,
    draftAgentDocument
  );

  useEffect(() => {
    setDraftAgentParameters(agentParameters);
  }, [agentParameters]);

  useEffect(() => {
    draftAgentDocumentRef.current = draftAgentDocument;
  }, [draftAgentDocument]);

  useEffect(() => {
    currentAgentDocumentRef.current = currentAgentDocument;
  }, [currentAgentDocument]);

  useEffect(() => {
    agentParametersRef.current = agentParameters;
  }, [agentParameters]);

  const syncAgentParametersFromDocument = useCallback((document: MatrixAgentDocument) => {
    const nextParameters = deriveAgentParametersFromDocument(document, agentParametersRef.current);
    setAgentParameters((current) =>
      areAgentParametersEqual(current, nextParameters) ? current : nextParameters
    );
    setDraftAgentParameters((current) =>
      areAgentParametersEqual(current, nextParameters) ? current : nextParameters
    );
  }, []);

  const commitEditedAgentDocument = useCallback(
    (nextAgentDocument: MatrixAgentDocument, options?: GraphDocumentChangeOptions) => {
      const nextUpdatedAt = new Date().toISOString();
      const shouldCommitToCurrentDocument =
        options?.commitToCurrentDocument !== false;
      const shouldInstallToRuntime = options?.installToRuntime !== false;
      const shouldPersistActiveBrain =
        options?.persistActiveBrain ?? shouldCommitToCurrentDocument;
      const normalizedAgentDocument: MatrixAgentDocument = {
        ...nextAgentDocument,
        metadata: {
          ...nextAgentDocument.metadata,
          updatedAt: nextUpdatedAt,
        },
      };

      setDraftGraphStatusOverride(null);
      setDraftAgentDocument(normalizedAgentDocument);
      if (shouldCommitToCurrentDocument) {
        setCurrentAgentDocument(normalizedAgentDocument);
      }
      if (shouldInstallToRuntime) {
        onRuntimeInstallRequest(normalizedAgentDocument);
      }

      const canPersistActiveBrain =
        validateMatrixDocument(normalizedAgentDocument, worldRegistry).length === 0;
      if (shouldPersistActiveBrain && canPersistActiveBrain) {
        onPersistActiveBrainAgent(normalizedAgentDocument, nextUpdatedAt);
      }
    },
    [onPersistActiveBrainAgent, onRuntimeInstallRequest, worldRegistry]
  );

  const handleDocumentChange = useCallback(
    (updater: (current: MatrixAgentDocument) => MatrixAgentDocument, options?: GraphDocumentChangeOptions) => {
      const currentDraftAgent = draftAgentDocumentRef.current;
      const nextAgentDocument = updater(currentDraftAgent);
      if (nextAgentDocument === currentDraftAgent) {
        return;
      }

      commitEditedAgentDocument(nextAgentDocument, options);
    },
    [commitEditedAgentDocument]
  );

  const handleAgentParametersApply = useCallback(
    (params: AgentParameters) => {
      setAgentParameters((current) =>
        areAgentParametersEqual(current, params) ? current : params
      );
      handleDocumentChange(
        (currentDocument) => hostProfile.reconcileAgentDocument(currentDocument, params.visionCells),
        GRAPH_SEMANTIC_CHANGE
      );
    },
    [handleDocumentChange, hostProfile]
  );

  const handleDraftAgentParametersChange = useCallback<
    React.Dispatch<React.SetStateAction<AgentParameters>>
  >((value) => {
    setDraftAgentParameters((current) =>
      typeof value === 'function' ? value(current) : value
    );
  }, []);

  const applyDraftAgentParameters = useCallback(() => {
    handleAgentParametersApply(draftAgentParameters);
  }, [draftAgentParameters, handleAgentParametersApply]);

  const resetDraftAgentParameters = useCallback(() => {
    setDraftAgentParameters(defaultAgentParameters);
  }, [defaultAgentParameters]);

  return {
    currentAgentDocument,
    currentAgentDocumentRef,
    draftAgentDocument,
    draftAgentDocumentRef,
    draftGraphStatusOverride,
    setCurrentAgentDocument,
    setDraftAgentDocument,
    setDraftGraphStatusOverride,
    agentParameters,
    draftAgentParameters,
    setAgentParameters,
    setDraftAgentParameters,
    syncAgentParametersFromBrain: syncAgentParametersFromDocument,
    draftProjectedVisionCellCount,
    agentDraftStatus,
    hasUnsavedDraftChanges,
    handleAgentParametersChange: setAgentParameters,
    handleAgentChange: handleDocumentChange,
    handleGraphAgentChange: handleDocumentChange,
    handleDraftAgentParametersChange,
    applyDraftAgentParameters,
    resetDraftAgentParameters,
    commitEditedAgentDocument,
  };
};
