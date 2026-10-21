import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MatrixAgentDocument, WorldRegistry } from '../../domain/brain';
import { buildAgentGraphViewModel, type MatrixLeafLinkRef } from '../editor/graph/agentGraphViewModel';
import { useGraphEditorCommands } from './useGraphEditorCommands';
import {
  createDefaultCanvasSessionState,
  createEmptySelectionState,
  useGraphDraftPositionState,
  useGraphFocusQueueState,
  useGraphSelectionInspectorState,
  useGraphViewportSessionState,
} from './useGraphEditorSessionState';
import { useScopedGraphCanvasSession } from './useScopedGraphCanvasSession';

export interface DetailModalData {
  type: 'node' | 'link';
  id: string;
}

export interface GraphLinkDetailData {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  fromRefNodeId: string;
  toRefNodeId: string;
  /** chem=化学突触（有向单格），gap=电突触（对称对），mixed=聚合链路种类混存。 */
  kind: 'chem' | 'gap' | 'mixed';
  weight: number;
  count: number;
  aggregate: boolean;
  inspectable: boolean;
  editable: boolean;
  /** 聚合链路里所有叶子端点都是神经元时才允许 chem/gap 切换。 */
  canToggleGap: boolean;
  leafLinkIds: string[];
}

export interface GraphPoint {
  x: number;
  y: number;
}

export interface GraphSelectionRect extends GraphPoint {
  width: number;
  height: number;
}

export interface GraphCanvasViewport extends GraphPoint {}
export interface GraphCanvasSessionState {
  viewport: GraphCanvasViewport;
  scale: number;
}
export interface GraphCanvasViewportMetrics {
  width: number;
  height: number;
  originX: number;
  originY: number;
}

export interface GraphSelectionState {
  nodeIds: string[];
  focusNodeId: string | null;
  linkId: string | null;
}

export interface GraphSelectionOptions {
  additive?: boolean;
}

export interface GraphNodePositionUpdate extends GraphPoint {
  nodeId: string;
}

interface UseSNNTopologyStateOptions {
  document: MatrixAgentDocument;
  worldRegistry: WorldRegistry;
  graphSessionToken?: string;
  runtimeActiveNodeIds?: string[];
  onDocumentChange?: (
    updater: (current: MatrixAgentDocument) => MatrixAgentDocument,
    options?: GraphDocumentChangeOptions
  ) => void;
}

export interface GraphDocumentChangeOptions {
  installToRuntime?: boolean;
  commitToCurrentDocument?: boolean;
  persistActiveBrain?: boolean;
}

const uniqueIds = (ids: string[]) => Array.from(new Set(ids));
const getDefaultNavigationPath = (document: MatrixAgentDocument): string[] =>
  document.rootGroupId ? [document.rootGroupId] : [];

const areStringArraysEqual = (left: string[], right: string[]) =>
  left.length === right.length && left.every((value, index) => value === right[index]);

const isNeuronNodeKind = (kind: string | undefined) => kind === 'neuron';

export const useSNNTopologyState = ({
  document,
  worldRegistry,
  graphSessionToken = 'default',
  runtimeActiveNodeIds = [],
  onDocumentChange,
}: UseSNNTopologyStateOptions) => {
  const [navigationPath, setNavigationPath] = useState<string[]>(() => getDefaultNavigationPath(document));
  const {
    selectionState,
    setSelectionState,
    showDetailModal,
    setShowDetailModal,
    selectionRect,
    setSelectionRect,
  } = useGraphSelectionInspectorState();
  const {
    canvasSession,
    setCanvasSession,
    canvasViewport,
    setCanvasViewport,
    canvasScale,
    setCanvasScale,
  } = useGraphViewportSessionState();
  const { draftNodePositions, setDraftNodePositions } = useGraphDraftPositionState();
  const {
    pendingFocusNodeId,
    setPendingFocusNodeId,
    pendingFocusLinkId,
    setPendingFocusLinkId,
  } = useGraphFocusQueueState();
  const editorSessionTokenRef = useRef(graphSessionToken);
  const {
    resetScopedCanvasSessions,
    setScopedCanvasOffset,
    setScopedCanvasScale,
    setScopedCanvasSession,
    syncCanvasViewportForScope,
  } = useScopedGraphCanvasSession({
    canvasSession,
    setCanvasViewport,
    setCanvasScale,
    setCanvasSession,
  });
  const setDocument = useCallback(
    (updater: (current: MatrixAgentDocument) => MatrixAgentDocument, options?: GraphDocumentChangeOptions) => {
      onDocumentChange?.(updater, options);
    },
    [onDocumentChange]
  );

  const agentViewModel = useMemo(
    () =>
      buildAgentGraphViewModel({
        document,
        navigationPath,
        draftNodePositions,
        runtimeActiveNodeIds,
        worldRegistry,
      }),
    [document, draftNodePositions, navigationPath, runtimeActiveNodeIds, worldRegistry]
  );
  const {
    breadcrumbs,
    currentScope,
    currentContainerKind,
    scopeKey,
    nodes,
    viewNodeByViewId,
    links,
    activeViewNodeIds,
  } = agentViewModel;
  const linkById = useMemo(
    () => new Map(links.map((link) => [link.id, link] as const)),
    [links]
  );
  const canvasScopeKey = `${document.metadata.id}:${scopeKey}`;
  const hasValidNavigationPath = useMemo(() => {
    if (navigationPath.length === 0) {
      return true;
    }

    const currentPath = agentViewModel.indexes.pathById.get(navigationPath[navigationPath.length - 1] ?? '');
    return currentPath != null && areStringArraysEqual(currentPath, navigationPath);
  }, [agentViewModel.indexes.pathById, navigationPath]);
  const localSelectableNodeIds = useMemo(
    () => new Set(nodes.filter((node) => !node.proxy).map((node) => node.viewId)),
    [nodes]
  );

  useEffect(() => {
    setSelectionState((currentSelection) => {
      const nextNodeIds = currentSelection.nodeIds.filter((nodeId) => localSelectableNodeIds.has(nodeId));
      const nextFocusNodeId =
        currentSelection.focusNodeId && nextNodeIds.includes(currentSelection.focusNodeId)
          ? currentSelection.focusNodeId
          : nextNodeIds[0] ?? null;
      const nextLinkId = currentSelection.linkId && links.some((link) => link.id === currentSelection.linkId)
        ? currentSelection.linkId
        : null;

      if (
        areStringArraysEqual(currentSelection.nodeIds, nextNodeIds) &&
        currentSelection.focusNodeId === nextFocusNodeId &&
        currentSelection.linkId === nextLinkId
      ) {
        return currentSelection;
      }

      return {
        nodeIds: nextNodeIds,
        focusNodeId: nextFocusNodeId,
        linkId: nextLinkId,
      };
    });
  }, [links, localSelectableNodeIds]);

  useEffect(() => {
    if (!pendingFocusNodeId || !localSelectableNodeIds.has(pendingFocusNodeId)) {
      return;
    }

    setSelectionState({
      nodeIds: [pendingFocusNodeId],
      focusNodeId: pendingFocusNodeId,
      linkId: null,
    });
    setPendingFocusNodeId(null);
  }, [localSelectableNodeIds, pendingFocusNodeId, setPendingFocusNodeId]);

  useEffect(() => {
    if (!pendingFocusLinkId || !links.some((link) => link.id === pendingFocusLinkId)) {
      return;
    }

    setSelectionState({
      nodeIds: [],
      focusNodeId: null,
      linkId: pendingFocusLinkId,
    });
    setPendingFocusLinkId(null);
  }, [links, pendingFocusLinkId, setPendingFocusLinkId]);

  const activeNode = useMemo(() => {
    if (showDetailModal?.type !== 'node') {
      return null;
    }

    return agentViewModel.indexes.nodeById.get(showDetailModal.id) ?? null;
  }, [agentViewModel.indexes.nodeById, showDetailModal]);

  const activeLink = useMemo<GraphLinkDetailData | null>(() => {
    if (showDetailModal?.type !== 'link') {
      return null;
    }

    const viewLink = linkById.get(showDetailModal.id);
    if (!viewLink) {
      return null;
    }

    const leafLinks = viewLink.leafLinkIds
      .map((leafLinkId) => agentViewModel.indexes.leafLinkById.get(leafLinkId))
      .filter((leafLink): leafLink is MatrixLeafLinkRef => leafLink != null);
    const kinds = new Set(leafLinks.map((leafLink) => leafLink.kind));
    const kind: GraphLinkDetailData['kind'] =
      viewLink.aggregate && kinds.size > 1 ? 'mixed' : leafLinks[0]?.kind ?? 'chem';
    const canToggleGap =
      leafLinks.length > 0 &&
      leafLinks.every((leafLink) => {
        const sourceNode = agentViewModel.indexes.nodeById.get(leafLink.sourceNodeId);
        const targetNode = agentViewModel.indexes.nodeById.get(leafLink.targetNodeId);
        return isNeuronNodeKind(sourceNode?.kind) && isNeuronNodeKind(targetNode?.kind);
      });

    return {
      id: viewLink.id,
      fromNodeId: viewLink.fromNodeId,
      toNodeId: viewLink.toNodeId,
      fromRefNodeId: viewLink.fromRefNodeId,
      toRefNodeId: viewLink.toRefNodeId,
      kind,
      weight: viewLink.weight,
      count: viewLink.count,
      aggregate: viewLink.aggregate,
      inspectable: viewLink.inspectable,
      editable: viewLink.editable,
      canToggleGap,
      leafLinkIds: [...viewLink.leafLinkIds],
    };
  }, [agentViewModel.indexes.leafLinkById, agentViewModel.indexes.nodeById, linkById, showDetailModal]);

  useEffect(() => {
    if (!showDetailModal) {
      return;
    }

    if (showDetailModal.type === 'node' && !activeNode) {
      setShowDetailModal(null);
      return;
    }

    if (showDetailModal.type === 'link' && !activeLink) {
      setShowDetailModal(null);
    }
  }, [activeLink, activeNode, setShowDetailModal, showDetailModal]);

  const resetEditorTransientState = useCallback(() => {
    setSelectionState(createEmptySelectionState());
    setSelectionRect(null);
    setShowDetailModal(null);
    setDraftNodePositions({});
    setPendingFocusNodeId(null);
    setPendingFocusLinkId(null);
  }, [setDraftNodePositions, setPendingFocusLinkId, setPendingFocusNodeId, setSelectionState, setShowDetailModal]);

  useEffect(() => {
    if (editorSessionTokenRef.current === graphSessionToken) {
      return;
    }

    editorSessionTokenRef.current = graphSessionToken;
    resetScopedCanvasSessions();
    setNavigationPath(getDefaultNavigationPath(document));
    resetEditorTransientState();
    setCanvasSession(createDefaultCanvasSessionState());
  }, [document, graphSessionToken, resetEditorTransientState, resetScopedCanvasSessions, setCanvasSession]);

  useEffect(() => {
    if (hasValidNavigationPath) {
      return;
    }

    setNavigationPath(getDefaultNavigationPath(document));
    resetEditorTransientState();
  }, [document, hasValidNavigationPath, resetEditorTransientState]);

  const navigateTo = useCallback(
    (nodeId: string) => {
      const viewNode = viewNodeByViewId.get(nodeId);
      if (!viewNode?.navigable) {
        return;
      }

      const path = agentViewModel.indexes.pathById.get(viewNode.refNodeId);
      if (!path) {
        return;
      }

      setNavigationPath(path);
      resetEditorTransientState();
    },
    [agentViewModel.indexes.pathById, resetEditorTransientState, viewNodeByViewId]
  );

  const navigateToBreadcrumb = useCallback(
    (breadcrumbId: string) => {
      if (breadcrumbId === 'root') {
        setNavigationPath(getDefaultNavigationPath(document));
      } else {
        const path = agentViewModel.indexes.pathById.get(breadcrumbId);
        if (!path) {
          return;
        }

        setNavigationPath(path);
      }

      resetEditorTransientState();
    },
    [document, agentViewModel.indexes.pathById, resetEditorTransientState]
  );

  const selectNode = useCallback(
    (nodeId: string | null, options?: GraphSelectionOptions) => {
      setSelectionRect(null);
      setSelectionState((currentSelection) => {
        if (!nodeId) {
          return createEmptySelectionState();
        }

        if (!localSelectableNodeIds.has(nodeId)) {
          return currentSelection;
        }

        if (options?.additive) {
          const alreadySelected = currentSelection.nodeIds.includes(nodeId);
          const nextNodeIds = alreadySelected
            ? currentSelection.nodeIds.filter((candidateId) => candidateId !== nodeId)
            : [...currentSelection.nodeIds, nodeId];
          return {
            nodeIds: nextNodeIds,
            focusNodeId: alreadySelected ? nextNodeIds.at(-1) ?? null : nodeId,
            linkId: null,
          };
        }

        return {
          nodeIds: [nodeId],
          focusNodeId: nodeId,
          linkId: null,
        };
      });
    },
    [localSelectableNodeIds]
  );

  const selectNodes = useCallback(
    (nodeIds: string[], options?: GraphSelectionOptions) => {
      setSelectionRect(null);
      const normalizedNodeIds = uniqueIds(nodeIds).filter((nodeId) => localSelectableNodeIds.has(nodeId));
      setSelectionState((currentSelection) => {
        if (options?.additive) {
          const mergedNodeIds = uniqueIds([...currentSelection.nodeIds, ...normalizedNodeIds]).filter((nodeId) =>
            localSelectableNodeIds.has(nodeId)
          );
          return {
            nodeIds: mergedNodeIds,
            focusNodeId: normalizedNodeIds.at(-1) ?? currentSelection.focusNodeId,
            linkId: null,
          };
        }

        return {
          nodeIds: normalizedNodeIds,
          focusNodeId: normalizedNodeIds.at(-1) ?? null,
          linkId: null,
        };
      });
    },
    [localSelectableNodeIds]
  );

  const selectLink = useCallback((linkId: string | null, options?: GraphSelectionOptions) => {
    setSelectionRect(null);
    setSelectionState((currentSelection) => {
      if (!linkId) {
        return createEmptySelectionState();
      }

      if (!links.some((link) => link.id === linkId)) {
        return currentSelection;
      }

      if (options?.additive) {
        return {
          nodeIds: [],
          focusNodeId: null,
          linkId: currentSelection.linkId === linkId ? null : linkId,
        };
      }

      return {
        nodeIds: [],
        focusNodeId: null,
        linkId,
      };
    });
  }, [links]);

  const clearSelection = useCallback(() => {
    setSelectionState(createEmptySelectionState());
    setSelectionRect(null);
  }, []);

  const beginSelectionRect = useCallback((point: GraphPoint) => {
    setSelectionRect({
      x: point.x,
      y: point.y,
      width: 0,
      height: 0,
    });
    setSelectionState(createEmptySelectionState());
  }, []);

  const updateSelectionRect = useCallback(
    (point: GraphPoint, intersectedNodeIds: string[]) => {
      setSelectionRect((currentRect) => {
        if (!currentRect) {
          return currentRect;
        }

        const nextRect = {
          x: currentRect.x,
          y: currentRect.y,
          width: point.x - currentRect.x,
          height: point.y - currentRect.y,
        };
        setSelectionState({
          nodeIds: intersectedNodeIds,
          focusNodeId: intersectedNodeIds.at(-1) ?? null,
          linkId: null,
        });

        return nextRect;
      });
    },
    [setSelectionState]
  );

  const cancelSelectionRect = useCallback(() => {
    setSelectionRect(null);
  }, []);

  const openNodeDetail = useCallback(
    (nodeId: string) => {
      const node = viewNodeByViewId.get(nodeId);
      if (!node) {
        return;
      }

      setShowDetailModal({ type: 'node', id: node.refNodeId });
      selectNode(nodeId);
    },
    [selectNode, viewNodeByViewId]
  );

  const openLinkDetail = useCallback(
    (linkId: string) => {
      setShowDetailModal({ type: 'link', id: linkId });
      selectLink(linkId);
    },
    [selectLink]
  );

  const closeDetailModal = useCallback(() => {
    setShowDetailModal(null);
  }, []);

  const dismissDetailModalIf = useCallback((predicate: (detail: DetailModalData) => boolean) => {
    setShowDetailModal((current) => {
      if (!current || !predicate(current)) {
        return current;
      }

      return null;
    });
  }, []);

  const clearDraftNodePositions = useCallback(() => {
    setDraftNodePositions({});
  }, []);

  const commandSessionEffects = useMemo(
    () => ({
      clearSelection,
      scheduleFocusNode: setPendingFocusNodeId,
      scheduleFocusLink: setPendingFocusLinkId,
      clearSelectionRect: cancelSelectionRect,
      clearDraftNodePositions,
      closeDetailModal,
      dismissDetailModalIf,
    }),
    [
      cancelSelectionRect,
      clearDraftNodePositions,
      clearSelection,
      closeDetailModal,
      dismissDetailModalIf,
      setPendingFocusLinkId,
      setPendingFocusNodeId,
    ]
  );

  const {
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
    toggleGroupExpanded,
    moveNodeOutToParent,
    moveSelectionIntoGroup,
    updateNodeLabelAndParams,
    updateLinkWeight,
    updateAggregateLinks,
  } = useGraphEditorCommands({
    setDocument,
    currentScope,
    currentContainerKind,
    currentChildren: agentViewModel.currentChildren,
    navigationPath,
    indexes: agentViewModel.indexes,
    localLeafIds: agentViewModel.localLeafIds,
    viewNodeByViewId,
    links,
    selectionState,
    draftNodePositions,
    setDraftNodePositions,
    sessionEffects: commandSessionEffects,
  });

  const enterScopeFromNode = useCallback((nodeId: string) => {
    const node = viewNodeByViewId.get(nodeId);
    if (!node) {
      return;
    }

    if (node.navigable) {
      navigateTo(nodeId);
    }
  }, [navigateTo, viewNodeByViewId]);

  const toggleInlineExpansionForNode = useCallback((nodeId: string) => {
    const node = viewNodeByViewId.get(nodeId);
    if (!node) {
      return;
    }

    if (node.kind === 'neuron-group' && node.local && !node.proxy && !node.previewOnly) {
      toggleGroupExpanded(nodeId);
    }
  }, [toggleGroupExpanded, viewNodeByViewId]);

  return {
    breadcrumbs,
    scopeKey,
    canvasScopeKey,
    currentScope,
    currentContainerKind,
    nodes,
    links,
    selectedNodeIds: selectionState.nodeIds,
    selectedNodeId: selectionState.focusNodeId,
    selectedLinkId: selectionState.linkId,
    selectionRect,
    showDetailModal,
    canvasViewport,
    canvasScale,
    viewNodeByViewId,
    activeViewNodeIds,
    activeNode,
    activeLink,
    navigateTo,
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
    dismissDetailModalIf,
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
    clearDraftNodePositions,
    setCanvasOffset: setScopedCanvasOffset,
    setCanvasSession: setScopedCanvasSession,
    setCanvasScale: setScopedCanvasScale,
    syncCanvasViewportForScope,
    updateNodeLabelAndParams,
    updateLinkWeight,
    updateAggregateLinks,
  };
};
