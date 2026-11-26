import React, { useState, useEffect, useRef, useMemo } from 'react';
import SimulationCanvas from './components/SimulationCanvas';
import ProjectLauncher from './components/ProjectLauncher';
import type { MatrixAgentDocument } from './domain/brain';
import { VISION_ACTION_HOST_PROFILE } from './host';
import { findAgentTemplateById } from './host/agentTemplates';
import { findWorldEnvironmentById } from './domain/world';
import type { SimulationControlMode } from './domain/world';
import BrainLibraryModal from './components/editor/BrainLibraryModal';
import EditorToolbar from './components/editor/EditorToolbar';
import GraphEditorPanel from './components/editor/GraphEditorPanel';
import SettingsPanel from './components/editor/SettingsPanel';
import type {
  AgentParameters,
  EditorTab,
  SettingsSection,
} from './components/editor/types';
import {
  GRAPH_DRAFT_ONLY_CHANGE,
} from './components/hooks/graphDocumentChangePolicy';
import { withChemEntry } from './domain/brain';
import { loadBrainLibraryWithStatus } from './storage/brainLibraryStorage';
import { useBrainLibraryCoordinator } from './components/hooks/useBrainLibraryCoordinator';
import { useGlobalRuntimeHotkeys } from './components/hooks/useGlobalRuntimeHotkeys';
import { useGraphNavigationCoordinator } from './components/hooks/useGraphNavigationCoordinator';
import { useAgentWorkspaceCoordinator } from './components/hooks/useAgentWorkspaceCoordinator';
import { useProjectRegistryCoordinator } from './components/hooks/useProjectRegistryCoordinator';
import { useSimulationRuntimeCoordinator } from './components/hooks/useSimulationRuntimeCoordinator';
import { useSplitLayoutController } from './components/hooks/useSplitLayoutController';
import './App.css';

declare global {
  interface Window {
    __NEURALSOUP_TEST_API__?: {
      injectValidDraftOnly: () => void;
      injectInvalidGraphDraft: () => void;
      injectInvalidStructureDraft: () => void;
      getGraphPathIds: () => string[];
      getActiveAgentId: () => string;
      getActiveBrainId: () => string | null;
      getDraftAgentId: () => string;
    };
  }
}

const DEFAULT_AGENT_PARAMETERS: AgentParameters = {
  visionCells: 36,
  visionRange: 250,
  visionAngle: 120,
};

const App: React.FC = () => {
  const hostProfile = VISION_ACTION_HOST_PROFILE;
  const worldRegistry = hostProfile.worldRegistry;
  const initialBrainLibraryLoad = useRef(loadBrainLibraryWithStatus(worldRegistry)).current;
  const initialAgentDocument = hostProfile.createSeedAgentDocument(36, '当前 Agent');
  const isE2ETestMode = import.meta.env.MODE === 'test' || import.meta.env.VITE_E2E === 'true';
  const pendingRuntimeInstallRequestRef = useRef<MatrixAgentDocument | null>(null);
  const pendingPersistActiveBrainRef = useRef<{
    document: MatrixAgentDocument;
    updatedAt: string;
  } | null>(null);
  const runtimeInstallRequestHandlerRef = useRef<(document: MatrixAgentDocument) => void>((document) => {
    pendingRuntimeInstallRequestRef.current = document;
  });
  const persistActiveBrainAgentRef = useRef<
    (document: MatrixAgentDocument, updatedAt: string) => void
  >((document, updatedAt) => {
    pendingPersistActiveBrainRef.current = { document, updatedAt };
  });
  const {
    appRef,
    simulationPanelRef,
    canvasWidth,
    canvasHeight,
    isStackedLayout,
    isResizingSplit,
    handleSplitPointerDown,
    handleSplitKeyDown,
    gameAreaStyle,
    controlAreaStyle,
  } = useSplitLayoutController();
  const [editorTab, setEditorTab] = useState<EditorTab>('graph');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('agent-parameters');
  const {
    currentAgentDocument,
    currentAgentDocumentRef,
    draftAgentDocument,
    draftAgentDocumentRef,
    setCurrentAgentDocument,
    setDraftAgentDocument,
    setDraftGraphStatusOverride,
    agentParameters,
    draftAgentParameters,
    syncAgentParametersFromBrain,
    draftProjectedVisionCellCount,
    agentDraftStatus,
    hasUnsavedDraftChanges: hasUnsavedWorkspaceChanges,
    handleAgentParametersChange,
    handleAgentChange,
    handleDraftAgentParametersChange,
    applyDraftAgentParameters,
    resetDraftAgentParameters,
  } = useAgentWorkspaceCoordinator({
    initialAgentDocument,
    defaultAgentParameters: DEFAULT_AGENT_PARAMETERS,
    worldRegistry,
    hostProfile,
    onRuntimeInstallRequest: (document) => {
      runtimeInstallRequestHandlerRef.current(document);
    },
    onPersistActiveBrainAgent: (document, updatedAt) => {
      persistActiveBrainAgentRef.current(document, updatedAt);
    },
  });
  const {
    runState,
    requestedLifecycleState,
    resetToken,
    stats,
    runtimeInstallRequest,
    agentRuntimeStatus,
    lastAppliedRuntimeInstallReceipt,
    hasPendingRuntimeInstall,
    setRuntimeInstallRequest,
    handleStartPause,
    handleReset,
    resetRuntimeForBrainSwitch,
    handleStatsUpdate,
    handleLifecycleChange,
    handleAgentRuntimeStatusChange,
    handleAgentRuntimeInstallApplied,
  } = useSimulationRuntimeCoordinator({
    initialAgentDocument,
    worldRegistry,
    currentAgentDocument,
  });
  const installedGraphSummary = agentRuntimeStatus.appliedSummary;
  const graphEditorSessionToken = currentAgentDocument.metadata.id;
  const {
    mirroredGraphPath,
    bridgeNavigateToPathId,
    syncMirroredGraphPath,
    registerBridgePathNavigator,
  } = useGraphNavigationCoordinator(graphEditorSessionToken);
  const {
    brainLibrary,
    activeBrainId,
    isBrainLibraryOpen,
    brainLibraryStatusMessage,
    openBrainLibrary,
    closeBrainLibrary,
    handleAdoptExternalBrain,
    handleCreateBrainFromCurrent,
    handleSelectBrain,
    handleImportBrain,
    handleExportBrain,
    handleRenameBrain,
    handleDeleteBrain,
    handleDuplicateBrain,
    persistActiveBrainAgent,
  } = useBrainLibraryCoordinator({
    initialBrains: initialBrainLibraryLoad.brains,
    initialStatusMessage: initialBrainLibraryLoad.status.message,
    worldRegistry,
    hostProfile,
    visionCells: agentParameters.visionCells,
    currentAgentId: currentAgentDocument.metadata.id,
    currentDraftAgentRef: draftAgentDocumentRef,
    hasUnsavedDraftChanges: hasUnsavedWorkspaceChanges || hasPendingRuntimeInstall,
    syncAgentParametersFromBrain,
    onActivateBrain: (brain) => {
      resetRuntimeForBrainSwitch();
      setCurrentAgentDocument(brain.agent);
      setRuntimeInstallRequest(brain.agent);
      setDraftAgentDocument(brain.agent);
      setDraftGraphStatusOverride(null);
      setEditorTab((currentTab) => (currentTab === 'graph' ? 'graph' : currentTab));
    },
    onAdoptCreatedBrain: (brain) => {
      setCurrentAgentDocument(brain.agent);
      setRuntimeInstallRequest(brain.agent);
      setDraftAgentDocument(brain.agent);
      setDraftGraphStatusOverride(null);
    },
    onRenameActiveBrainMetadata: (_brainId, document) => {
      setCurrentAgentDocument((currentDocument) => ({
        ...currentDocument,
        metadata: { ...document.metadata },
      }));
      setRuntimeInstallRequest((currentDocument) => ({
        ...currentDocument,
        metadata: { ...document.metadata },
      }));
      setDraftAgentDocument((currentDocument) => ({
        ...currentDocument,
        metadata: { ...document.metadata },
      }));
    },
    onDeleteActiveBrainFallback: (fallbackDocument) => {
      setCurrentAgentDocument(fallbackDocument);
      setRuntimeInstallRequest(fallbackDocument);
      setDraftAgentDocument(fallbackDocument);
      setDraftGraphStatusOverride(null);
      resetRuntimeForBrainSwitch();
    },
  });
  const existingBrainIds = useMemo(
    () => new Set(brainLibrary.map((brain) => brain.agent.metadata.id)),
    [brainLibrary]
  );
  const {
    projects,
    activeProject,
    activeProjectId,
    statusMessage: projectStatusMessage,
    handleCreateProject,
    handleSelectProject,
    handleDeleteProject,
    handleExitToLauncher,
  } = useProjectRegistryCoordinator({
    existingBrainIds,
    adoptBrainFromDocument: (name, document) => handleAdoptExternalBrain(name, document),
    activateBrainById: (brainId) => handleSelectBrain(brainId),
  });

  useEffect(() => {
    runtimeInstallRequestHandlerRef.current = setRuntimeInstallRequest;
    if (pendingRuntimeInstallRequestRef.current) {
      setRuntimeInstallRequest(pendingRuntimeInstallRequestRef.current);
      pendingRuntimeInstallRequestRef.current = null;
    }
  }, [setRuntimeInstallRequest]);

  useEffect(() => {
    persistActiveBrainAgentRef.current = persistActiveBrainAgent;
    if (pendingPersistActiveBrainRef.current) {
      const { document, updatedAt } = pendingPersistActiveBrainRef.current;
      persistActiveBrainAgent(document, updatedAt);
      pendingPersistActiveBrainRef.current = null;
    }
  }, [persistActiveBrainAgent]);

  useGlobalRuntimeHotkeys({
    enabled: activeProjectId !== null && !isBrainLibraryOpen,
    onToggleRunPause: handleStartPause,
  });

  // E2E 播种在 main.tsx 渲染前同步完成（见 host/e2eStartupSeed.ts），
  // 避免 effect 异步落盘与测试改写 localStorage 的时机竞争。

  const hasUnsavedWorkspaceEdits = hasUnsavedWorkspaceChanges || hasPendingRuntimeInstall;
  const confirmLauncherProjectSwitch = (): boolean =>
    !hasUnsavedWorkspaceEdits ||
    window.confirm('当前 Brain 存在尚未保存或未安装的草稿改动。切换项目会丢失这些编辑内容，是否继续？');

  const handleLauncherCreateProject = (options: {
    name: string;
    worldEnvironmentId: string;
    agentTemplateId: string;
  }) => {
    if (!confirmLauncherProjectSwitch()) {
      return;
    }
    const template = findAgentTemplateById(options.agentTemplateId);
    if (!template) {
      return;
    }
    handleCreateProject({
      ...options,
      templateDocument: template.createDocument(36, options.name || '未命名项目'),
    });
  };

  const handleLauncherSelectProject = (project: Parameters<typeof handleSelectProject>[0]) => {
    if (!confirmLauncherProjectSwitch()) {
      return;
    }
    handleSelectProject(project);
  };

  const activeWorldEnvironment = activeProject
    ? findWorldEnvironmentById(activeProject.worldEnvironmentId)
    : null;

  const formatNumber = (num: number): string => {
    return num.toLocaleString();
  };

  useEffect(() => {
    if (!isE2ETestMode) {
      delete window.__NEURALSOUP_TEST_API__;
      return;
    }

    window.__NEURALSOUP_TEST_API__ = {
      injectValidDraftOnly: () => {
        handleAgentChange(
          (current) => {
            const sourceIndex = current.nodes.findIndex((node) => node.id === 'vision-R-0');
            const targetIndex = current.nodes.findIndex((node) => node.id === 'neuron-2');
            if (sourceIndex < 0 || targetIndex < 0) {
              return current;
            }
            if (current.chem[sourceIndex][targetIndex] !== 0) {
              return current;
            }

            return withChemEntry(current, sourceIndex, targetIndex, 1);
          },
          GRAPH_DRAFT_ONLY_CHANGE
        );
      },
      injectInvalidGraphDraft: () => {
        // 输出节点作为化学源：矩阵条目非法，草稿应显示 invalid。
        handleAgentChange(
          (draft) => {
            const outputIndex = draft.nodes.findIndex((node) => node.id === 'output-move-forward');
            const targetIndex = draft.nodes.findIndex((node) => node.id === 'neuron-1');
            if (outputIndex < 0 || targetIndex < 0) {
              return draft;
            }
            if (draft.chem[outputIndex][targetIndex] !== 0) {
              return draft;
            }

            return withChemEntry(draft, outputIndex, targetIndex, 1);
          },
          GRAPH_DRAFT_ONLY_CHANGE
        );
      },
      injectInvalidStructureDraft: () => {
        // 挂不到 root 的孤儿分组：结构校验应报 invalid-group-structure。
        handleAgentChange(
          (draft) => {
            if (draft.groups.some((group) => group.id === 'invalid-orphan-group')) {
              return draft;
            }

            return {
              ...draft,
              groups: [
                ...draft.groups,
                {
                  id: 'invalid-orphan-group',
                  label: 'Invalid Orphan',
                  children: [],
                },
              ],
            };
          },
          GRAPH_DRAFT_ONLY_CHANGE
        );
      },
      getGraphPathIds: () => mirroredGraphPath.map((item) => item.id),
      getActiveAgentId: () => currentAgentDocumentRef.current.metadata.id,
      getActiveBrainId: () => activeBrainId,
      getDraftAgentId: () => draftAgentDocumentRef.current.metadata.id,
    };

    return () => {
      delete window.__NEURALSOUP_TEST_API__;
    };
  }, [activeBrainId, currentAgentDocumentRef, draftAgentDocumentRef, handleAgentChange, isE2ETestMode, mirroredGraphPath]);

  if (activeProjectId === null) {
    return (
      <ProjectLauncher
        projects={projects}
        statusMessage={projectStatusMessage}
        activeProjectId={activeProjectId}
        onSelectProject={handleLauncherSelectProject}
        onCreateProject={handleLauncherCreateProject}
        onDeleteProject={handleDeleteProject}
      />
    );
  }

  return (
    <div
      ref={appRef}
      className={`app ${isStackedLayout ? 'app-stacked' : 'app-split'} ${isResizingSplit ? 'is-resizing' : ''}`}
      data-testid="app-shell"
    >
      <div
        ref={simulationPanelRef}
        className="game-area"
        data-testid="simulation-panel"
        style={gameAreaStyle}
      >
        <SimulationCanvas
          width={canvasWidth}
          height={canvasHeight}
          hostProfile={hostProfile}
          controlMode={'snn' as Extract<SimulationControlMode, 'keyboard' | 'snn'>}
          runtimeInstallRequest={runtimeInstallRequest}
          agentParameters={agentParameters}
          requestedLifecycleState={requestedLifecycleState}
          resetToken={resetToken}
          worldWidth={activeWorldEnvironment?.worldSize.width}
          worldHeight={activeWorldEnvironment?.worldSize.height}
          onStatsUpdate={handleStatsUpdate}
          onLifecycleChange={handleLifecycleChange}
          onAgentParametersChange={handleAgentParametersChange}
          onAgentRuntimeStatusChange={handleAgentRuntimeStatusChange}
          onAgentRuntimeInstallApplied={handleAgentRuntimeInstallApplied}
        />
        <div className="game-stats-overlay">
          <div className="game-stat-chip">
            <span className="game-stat-key">FPS</span>
            <span className="game-stat-value" data-testid="fps-value">{stats.fps.toFixed(1)}</span>
          </div>
          <div className="game-stat-chip">
            <span className="game-stat-key">Reward</span>
            <span className="game-stat-value positive" data-testid="reward-value">{formatNumber(stats.totalReward)}</span>
          </div>
        </div>
      </div>

      <div
        className={`app-splitter ${isStackedLayout ? 'app-splitter-stacked' : 'app-splitter-inline'}`}
        data-testid="app-splitter"
        role="separator"
        aria-label="调整游戏区和编辑区大小"
        aria-orientation={isStackedLayout ? 'horizontal' : 'vertical'}
        tabIndex={0}
        onPointerDown={handleSplitPointerDown}
        onKeyDown={handleSplitKeyDown}
      />

      <div className="control-area" data-testid="control-panel" style={controlAreaStyle}>
        <EditorToolbar
          editorTab={editorTab}
          mirroredGraphPath={mirroredGraphPath}
          runState={runState}
          projectLabel={activeProject?.name ?? null}
          onBrainLibraryOpen={openBrainLibrary}
          onEditorTabChange={setEditorTab}
          onBridgeNavigateToPathId={bridgeNavigateToPathId}
          onStartPause={handleStartPause}
          onReset={handleReset}
          onExitToLauncher={handleExitToLauncher}
        />

        <div className="diagnostic-strip diagnostic-strip-hidden" data-testid="app-diagnostics" aria-hidden="true">
          <span data-testid="simulation-run-state">{runState}</span>
          <span data-testid="control-mode-value">snn</span>
          <span data-testid="editor-tab-value">{editorTab}</span>
          <span data-testid="settings-section-value">{settingsSection}</span>
          <span data-testid="vision-cells-value">{agentParameters.visionCells}</span>
          <span data-testid="vision-range-value">{agentParameters.visionRange}</span>
          <span data-testid="vision-angle-value">{agentParameters.visionAngle}</span>
          <span data-testid="graph-ir-validation-count">{agentDraftStatus.issues.length}</span>
          <span data-testid="graph-ir-runtime-state">{agentRuntimeStatus.state}</span>
          <span data-testid="graph-ir-runtime-validation-count">{agentRuntimeStatus.issues.length}</span>
          <span data-testid="graph-ir-runtime-message">{agentRuntimeStatus.message ?? ''}</span>
          <span data-testid="graph-ir-installed-agent-id">{lastAppliedRuntimeInstallReceipt.agentId}</span>
          <span data-testid="graph-ir-installed-input-count">{installedGraphSummary.inputSignalCount}</span>
          <span data-testid="graph-ir-installed-neuron-count">{installedGraphSummary.neuronCount}</span>
          <span data-testid="graph-ir-installed-output-count">{installedGraphSummary.outputSignalCount}</span>
          <span data-testid="graph-ir-installed-link-count">{installedGraphSummary.connectionCount}</span>
        </div>

        <div className={`content-area ${editorTab === 'settings' ? 'settings-mode' : 'snn-mode'}`}>
          <GraphEditorPanel
            isActive={editorTab === 'graph'}
            document={draftAgentDocument}
            graphSessionToken={graphEditorSessionToken}
            visionCells={draftProjectedVisionCellCount}
            installedSummary={installedGraphSummary}
            worldRegistry={worldRegistry}
            runtimeStatus={agentRuntimeStatus}
            draftStatus={agentDraftStatus}
            onDocumentChange={handleAgentChange}
            onMirroredGraphPathSync={syncMirroredGraphPath}
            onBridgePathNavigatorRegister={registerBridgePathNavigator}
          />
          <div
            className={`content-panel settings-control ${editorTab === 'settings' ? 'is-active' : 'is-hidden'}`}
            aria-hidden={editorTab !== 'settings'}
          >
            <SettingsPanel
              agentParameters={agentParameters}
              draftAgentParameters={draftAgentParameters}
              settingsSection={settingsSection}
              onSettingsSectionChange={setSettingsSection}
              onDraftAgentParametersChange={handleDraftAgentParametersChange}
              onApplyAgentParameters={applyDraftAgentParameters}
              onResetDefaults={resetDraftAgentParameters}
            />
          </div>
        </div>
        <BrainLibraryModal
          activeBrainId={activeBrainId}
          brains={brainLibrary}
          isOpen={isBrainLibraryOpen}
          statusMessage={brainLibraryStatusMessage}
          onClose={closeBrainLibrary}
          onCreateFromCurrent={handleCreateBrainFromCurrent}
          onSelectBrain={handleSelectBrain}
          onRenameBrain={handleRenameBrain}
          onDeleteBrain={handleDeleteBrain}
          onDuplicateBrain={handleDuplicateBrain}
          onExportBrain={handleExportBrain}
          onImportBrain={handleImportBrain}
        />
      </div>
    </div>
  );
};

export default App;
