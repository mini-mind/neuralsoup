import React, { useEffect, useRef, useState } from 'react';
import SNNTopologyEditor from '../SNNTopologyEditor';
import type { MatrixAgentDocument, MatrixAgentSummary, WorldRegistry } from '../../domain/brain';
import type { AgentDraftStatus, AgentRuntimeActivitySnapshot, AgentRuntimeStatus } from '../../types/agentRuntime';
import type { GraphPathItem } from './types';
import type { GraphDocumentChangeOptions } from '../hooks/useSNNTopologyState';

interface GraphEditorPanelProps {
  isActive: boolean;
  document: MatrixAgentDocument;
  graphSessionToken: string;
  visionCells: number;
  installedSummary: MatrixAgentSummary;
  worldRegistry: WorldRegistry;
  runtimeStatus: AgentRuntimeStatus;
  draftStatus: AgentDraftStatus;
  runtimeActivity: AgentRuntimeActivitySnapshot;
  onDocumentChange: (
    updater: (current: MatrixAgentDocument) => MatrixAgentDocument,
    options?: GraphDocumentChangeOptions
  ) => void;
  onMirroredGraphPathSync: (graphPath: GraphPathItem[], sourceSessionToken: string) => void;
  onBridgePathNavigatorRegister: (navigate: (pathId: string) => void, sourceSessionToken: string) => void;
}

const GraphEditorPanel: React.FC<GraphEditorPanelProps> = ({
  isActive,
  document,
  graphSessionToken,
  visionCells,
  installedSummary,
  worldRegistry,
  runtimeStatus,
  draftStatus,
  runtimeActivity,
  onDocumentChange,
  onMirroredGraphPathSync,
  onBridgePathNavigatorRegister
}) => {
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const viewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) {
      return;
    }

    const updateViewport = () => {
      const rect = container.getBoundingClientRect();
      setViewport((current) => {
        const next = {
          width: Math.max(0, Math.floor(rect.width)),
          height: Math.max(0, Math.floor(rect.height))
        };

        if (current.width === next.width && current.height === next.height) {
          return current;
        }

        return next;
      });
    };

    updateViewport();
    const observer = new ResizeObserver(updateViewport);
    observer.observe(container);

    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div
      ref={viewportRef}
      className={`content-panel snn-control ${isActive ? 'is-active' : 'is-hidden'}`}
      data-testid="topology-viewport"
      aria-hidden={!isActive}
    >
      <div className="graph-primary-panel">
        <SNNTopologyEditor
          width={Math.max(viewport.width, 1)}
          height={Math.max(viewport.height, 1)}
          document={document}
          graphSessionToken={graphSessionToken}
          visionCells={visionCells}
          installedSummary={installedSummary}
          worldRegistry={worldRegistry}
          onDocumentChange={onDocumentChange}
          onMirroredGraphPathSync={onMirroredGraphPathSync}
          onBridgePathNavigatorRegister={onBridgePathNavigatorRegister}
          runtimeStatus={runtimeStatus}
          draftStatus={draftStatus}
          runtimeActivity={runtimeActivity}
          isActive={isActive}
        />
      </div>
    </div>
  );
};

export default GraphEditorPanel;
