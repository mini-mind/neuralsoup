import React, { useEffect, useMemo, useState } from 'react';
import type { MatrixAgentDocument, MatrixAgentSummary, WorldRegistry } from '../domain/brain';
import type { AgentDraftStatus, AgentRuntimeStatus } from '../types/agentRuntime';
import ClusterCreateDialog, { type ClusterCreateRequest } from './editor/graph/ClusterCreateDialog';
import GraphDetailPanel from './editor/graph/GraphDetailPanel';
import GraphTopologyCanvas from './editor/graph/GraphTopologyCanvas';
import GraphTopologyDiagnostics from './editor/graph/GraphTopologyDiagnostics';
import { clampZoom } from './editor/graph/tools/canvasGeometry';
import { useGraphCanvasAssembly } from './editor/graph/useGraphCanvasAssembly';
import { useGraphTopologyDiagnosticsModel } from './editor/graph/useGraphTopologyDiagnosticsModel';
import type { GraphLinkUpdatePayload } from './editor/graph/graphNodeUpdate';
import type { GraphPathItem } from './editor/types';
import { useSNNTopologyState, type GraphDocumentChangeOptions } from './hooks/useSNNTopologyState';
import './SNNTopologyEditor.css';

interface SNNTopologyEditorProps {
  width: number;
  height: number;
  document: MatrixAgentDocument;
  graphSessionToken: string;
  visionCells?: number;
  installedSummary?: MatrixAgentSummary;
  worldRegistry: WorldRegistry;
  onDocumentChange?: (
    updater: (current: MatrixAgentDocument) => MatrixAgentDocument,
    options?: GraphDocumentChangeOptions
  ) => void;
  onMirroredGraphPathSync?: (graphPath: GraphPathItem[], sourceSessionToken: string) => void;
  onBridgePathNavigatorRegister?: (navigate: (pathId: string) => void, sourceSessionToken: string) => void;
  runtimeStatus: AgentRuntimeStatus;
  draftStatus: AgentDraftStatus;
  isActive?: boolean;
}

const SNNTopologyEditor: React.FC<SNNTopologyEditorProps> = ({
  width,
  height,
  document,
  graphSessionToken,
  visionCells = 36,
  installedSummary,
  worldRegistry,
  onDocumentChange,
  onMirroredGraphPathSync,
  onBridgePathNavigatorRegister,
  runtimeStatus,
  draftStatus,
  isActive = true,
}) => {
  const DETAIL_PANEL_WIDTH = 300;
  const state = useSNNTopologyState({
    document,
    worldRegistry,
    graphSessionToken,
    onDocumentChange,
  });
  const [clusterCreateRequest, setClusterCreateRequest] = useState<ClusterCreateRequest | null>(null);

  const openClusterCreateAt = (kind: ClusterCreateRequest['kind'], x: number, y: number) => {
    setClusterCreateRequest({ kind, x, y });
  };

  const handleClusterCreateConfirm = (
    request: ClusterCreateRequest,
    options: { count: number; jitter: number; label: string }
  ) => {
    appendNeuronClusterAt(request.kind, request.x, request.y, options);
    setClusterCreateRequest(null);
  };
  const {
    breadcrumbs,
    canvasScopeKey,
    currentScope,
    currentContainerKind,
    nodes,
    links,
    selectedNodeIds,
    selectedNodeId,
    selectedLinkId,
    selectionRect,
    showDetailModal,
    activeNode,
    activeLink,
    navigateToBreadcrumb,
    selectNodes,
    selectNode,
    selectLink,
    clearSelection,
    beginSelectionRect,
    updateSelectionRect,
    cancelSelectionRect,
    openNodeDetail,
    openLinkDetail,
    closeDetailModal,
    enterScopeFromNode,
    toggleInlineExpansionForNode,
    connectSourceNodesToTarget,
    updateNodePositionsInDraft,
    discardNodeDraftPositions,
    persistNodePositions,
    removeSelected,
    addNeuronAt,
    addNeuronGroupAt,
    appendNeuronClusterAt,
    addInputSignalAt,
    addOutputSignalAt,
    createNeuronAndConnectAt,
    aggregateSelectedNodes,
    ungroupNode,
    moveNodeOutToParent,
    moveSelectionIntoGroup,
    setCanvasOffset: setCanvasOffsetState,
    setCanvasSession: setCanvasSessionState,
    syncCanvasViewportForScope,
    canvasViewport,
    canvasScale,
    updateNodeLabelAndParams,
    updateLinkWeight,
    updateAggregateLinks,
  } = state;

  const handleLinkDetailUpdate = (linkId: string, payload: number | GraphLinkUpdatePayload) => {
    if (typeof payload === 'number') {
      updateLinkWeight(linkId, payload);
      return;
    }

    const targetLink = links.find((link) => link.id === linkId) ?? null;
    if (targetLink?.aggregate) {
      updateAggregateLinks(targetLink.leafLinkIds, payload);
      return;
    }

    updateLinkWeight(linkId, payload);
  };

  const selectedCount = selectedNodeIds.length + (selectedLinkId ? 1 : 0);

  // 详情停靠面板打开时挤占画布宽度（Nengo 式侧栏），画布投影随之收敛。
  const isDetailPanelOpen = showDetailModal !== null;
  const canvasWidth = Math.max(width - (isDetailPanelOpen ? DETAIL_PANEL_WIDTH : 0), 200);

  const canCreateNeuronHere = currentContainerKind === 'root' || currentContainerKind === 'neuron-group';
  const canCreateSignalHere = currentContainerKind === 'root' || currentContainerKind === 'neuron-group';
  const canAggregateSelection =
    (currentContainerKind === 'root' || currentContainerKind === 'neuron-group') && selectedNodeIds.length > 1;
  const canUngroupNodesHere = currentContainerKind === 'root' || currentContainerKind === 'neuron-group';
  const hasContainerParent = currentScope === 'child';
  const canMoveNodeOutToParent = currentContainerKind === 'neuron-group' && hasContainerParent;
  const canMoveSelectionIntoGroup =
    (currentContainerKind === 'root' || currentContainerKind === 'neuron-group') && selectedNodeIds.length > 0;
  const canMoveSelectionOutToParent = currentContainerKind === 'neuron-group' && hasContainerParent && selectedNodeIds.length > 0;
  const canvasCapabilities = {
    canCreateNodeAtCanvasContext: canCreateNeuronHere,
    canCreateSignalAtCanvasContext: canCreateSignalHere,
    canAggregateSelection,
    canUngroupGroupNode: canUngroupNodesHere,
    canMoveNodeOutToParent,
    canMoveSelectionIntoGroup,
    canMoveSelectionOutToParent,
  } as const;

  // callbacks 身份必须稳定：session 控制器的 cancelSession 依赖它，
  // 否则 isActive=false 的 effect 会在每次渲染后重新触发并反复清空草稿位置。
  const canvasCallbacks = useMemo(
    () => ({
      onSelectionBoxStart: beginSelectionRect,
      onSelectionBoxUpdate: updateSelectionRect,
      onSelectionBoxCancel: cancelSelectionRect,
      onSelectionClear: clearSelection,
      onConnectNodes: connectSourceNodesToTarget,
      onCreateNodeAndConnectAt: createNeuronAndConnectAt,
      onDraftNodePositionsUpdate: updateNodePositionsInDraft,
      onDraftNodePositionsDiscard: discardNodeDraftPositions,
      onNodePositionsPersist: persistNodePositions,
      onNodeSelect: selectNode,
      onNodesSelect: selectNodes,
      onDetailClose: closeDetailModal,
      onSelectionRemove: removeSelected,
    }),
    [
      beginSelectionRect,
      updateSelectionRect,
      cancelSelectionRect,
      clearSelection,
      connectSourceNodesToTarget,
      createNeuronAndConnectAt,
      updateNodePositionsInDraft,
      discardNodeDraftPositions,
      persistNodePositions,
      selectNode,
      selectNodes,
      closeDetailModal,
      removeSelected,
    ]
  );

  const {
    surfaceRef,
    sceneRef,
    scene,
    nodeCentersSummary,
    nodeViewPositionsSummary,
    interaction,
    contextMenu,
    contextMenuPosition,
    pendingLinkLine,
    closeContextMenu,
    handleCanvasMouseDown,
    handleCanvasContextMenu,
    handleNodeMouseDown,
    handleNodeContextMenu,
  } = useGraphCanvasAssembly({
    width: canvasWidth,
    height,
    isActive,
    currentScope,
    scopeKey: canvasScopeKey,
    nodes,
    selectedNodeIds,
    capabilities: canvasCapabilities,
    canvasViewport,
    setCanvasOffset: setCanvasOffsetState,
    setCanvasSession: setCanvasSessionState,
    syncCanvasViewportForScope,
    canvasScale,
    callbacks: canvasCallbacks,
    hasOpenDetailModal: showDetailModal !== null,
  });

  // Nengo 式视图控制：工具栏缩放与"适配视图"整设会话（视口 + 缩放一起收敛）。
  const ZOOM_STEP = 1.2;
  const handleCanvasZoomIn = () => {
    setCanvasSessionState({ viewport: canvasViewport, scale: clampZoom(canvasScale * ZOOM_STEP) });
  };
  const handleCanvasZoomOut = () => {
    setCanvasSessionState({ viewport: canvasViewport, scale: clampZoom(canvasScale / ZOOM_STEP) });
  };
  const handleCanvasZoomFit = () => {
    const nextScale = clampZoom(
      Math.min(canvasWidth / Math.max(scene.size.width, 1), height / Math.max(scene.size.height, 1))
    );
    setCanvasSessionState({
      viewport: {
        x: (canvasWidth - scene.size.width * nextScale) / 2,
        y: (height - scene.size.height * nextScale) / 2,
      },
      scale: nextScale,
    });
  };

  const diagnostics = useGraphTopologyDiagnosticsModel({
    document,
    visionCells,
    installedSummary: installedSummary ?? draftStatus.summary,
    runtimeStatus,
    draftStatus,
    nodeCount: nodes.length,
    connectionCount: links.filter((link) => !link.aggregate).length,
    selectedCount,
    selectedNodeId,
    selectedLinkId,
    nodeCentersSummary,
    nodeViewPositionsSummary,
    currentScope,
    canvasViewport,
    canvasScale,
  });

  useEffect(() => {
    onMirroredGraphPathSync?.(
      breadcrumbs.map((item) => ({ id: item.id, label: item.label })),
      graphSessionToken
    );
  }, [breadcrumbs, graphSessionToken, onMirroredGraphPathSync]);

  useEffect(() => {
    if (!onBridgePathNavigatorRegister) {
      return;
    }

    onBridgePathNavigatorRegister(navigateToBreadcrumb, graphSessionToken);
  }, [graphSessionToken, navigateToBreadcrumb, onBridgePathNavigatorRegister]);

  return (
    <div className="snn-topology-editor" data-testid="topology-editor">
      <GraphTopologyDiagnostics
        {...diagnostics}
      />
      {canMoveSelectionOutToParent && selectedNodeId ? (
        <div className="topology-inline-actions">
          <button
            type="button"
            className="topology-inline-action"
            data-testid="topology-action-move-out"
            onClick={() => moveNodeOutToParent(selectedNodeId)}
          >
            移到上一级
          </button>
        </div>
      ) : null}

      <div className="snn-topology-editor-body">
        <div className="snn-topology-editor-canvas">
          <GraphTopologyCanvas
            surfaceRef={surfaceRef}
            sceneRef={sceneRef}
            width={canvasWidth}
            height={height}
            scene={scene}
            canvasViewport={canvasViewport}
            canvasScale={canvasScale}
            interaction={interaction}
            contextMenu={contextMenu}
            contextMenuPosition={contextMenuPosition}
            pendingLinkLine={pendingLinkLine}
            selectionRect={selectionRect}
            links={links}
            selectedNodeIds={selectedNodeIds}
            selectedLinkId={selectedLinkId}
            capabilities={canvasCapabilities}
            onCanvasContextMenu={handleCanvasContextMenu}
            onCanvasMouseDown={handleCanvasMouseDown}
            onNodeMouseDown={handleNodeMouseDown}
            onNodeContextMenu={handleNodeContextMenu}
            onSelectLink={selectLink}
            onOpenLinkDetail={openLinkDetail}
            onNavigateToNode={enterScopeFromNode}
            onOpenNodeDetail={openNodeDetail}
            onCloseContextMenu={closeContextMenu}
            onAddNeuronAt={addNeuronAt}
            onAddNeuronGroupAt={addNeuronGroupAt}
            onOpenClusterCreateAt={openClusterCreateAt}
            onAddInputSignalAt={addInputSignalAt}
            onAddOutputSignalAt={addOutputSignalAt}
            onAggregateSelectedNodes={aggregateSelectedNodes}
            onUngroupNode={ungroupNode}
            onToggleGroupExpanded={toggleInlineExpansionForNode}
            onMoveNodeOutToParent={moveNodeOutToParent}
            onMoveSelectionIntoGroup={moveSelectionIntoGroup}
            onRemoveSelection={removeSelected}
            onZoomIn={handleCanvasZoomIn}
            onZoomOut={handleCanvasZoomOut}
            onZoomFit={handleCanvasZoomFit}
          />
        </div>

        <GraphDetailPanel
          detailModal={showDetailModal}
          activeNode={activeNode}
          activeLink={activeLink}
          onClose={closeDetailModal}
          onUpdateNode={updateNodeLabelAndParams}
          onUpdateLink={handleLinkDetailUpdate}
        />
      </div>

      {clusterCreateRequest ? (
        <ClusterCreateDialog
          request={clusterCreateRequest}
          onCancel={() => setClusterCreateRequest(null)}
          onConfirm={handleClusterCreateConfirm}
        />
      ) : null}
    </div>
  );
};

export default SNNTopologyEditor;
