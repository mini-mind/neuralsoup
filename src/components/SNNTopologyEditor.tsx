import React, { useEffect, useMemo } from 'react';
import type { MatrixAgentDocument, MatrixAgentSummary, WorldRegistry } from '../domain/brain';
import type { AgentDraftStatus, AgentRuntimeActivitySnapshot, AgentRuntimeStatus } from '../types/agentRuntime';
import GraphDetailModal from './editor/graph/GraphDetailModal';
import GraphTopologyCanvas from './editor/graph/GraphTopologyCanvas';
import GraphTopologyDiagnostics from './editor/graph/GraphTopologyDiagnostics';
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
  runtimeActivity: AgentRuntimeActivitySnapshot;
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
  runtimeActivity,
  isActive = true,
}) => {
  const state = useSNNTopologyState({
    document,
    worldRegistry,
    graphSessionToken,
    runtimeActiveNodeIds: runtimeActivity.activeNodeIds,
    onDocumentChange,
  });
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
    activeViewNodeIds,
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
    width,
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

  const diagnostics = useGraphTopologyDiagnosticsModel({
    document,
    visionCells,
    installedSummary: installedSummary ?? draftStatus.summary,
    runtimeStatus,
    draftStatus,
    runtimeActivity,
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

      <GraphTopologyCanvas
        surfaceRef={surfaceRef}
        sceneRef={sceneRef}
        width={width}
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
        activeViewNodeIds={activeViewNodeIds}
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
        onAddInputSignalAt={addInputSignalAt}
        onAddOutputSignalAt={addOutputSignalAt}
        onAggregateSelectedNodes={aggregateSelectedNodes}
        onUngroupNode={ungroupNode}
        onToggleGroupExpanded={toggleInlineExpansionForNode}
        onMoveNodeOutToParent={moveNodeOutToParent}
        onMoveSelectionIntoGroup={moveSelectionIntoGroup}
        onRemoveSelection={removeSelected}
      />

      <GraphDetailModal
        detailModal={showDetailModal}
        activeNode={activeNode}
        activeLink={activeLink}
        onClose={closeDetailModal}
        onUpdateNode={updateNodeLabelAndParams}
        onUpdateLink={handleLinkDetailUpdate}
      />
    </div>
  );
};

export default SNNTopologyEditor;
