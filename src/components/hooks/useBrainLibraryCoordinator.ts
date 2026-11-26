import { useCallback, useEffect, useRef, useState } from 'react';
import type { MatrixAgentDocument, WorldRegistry } from '../../domain/brain';
import type { HostRuntimeProfile } from '../../host';
import {
  type BrainLibraryRecord,
  createBrainLibraryItemFromAgent,
  deleteBrainLibraryItem,
  duplicateBrainLibraryItem,
  renameBrainLibraryItem,
  upsertBrainLibraryItemAgent,
} from '../../storage/brainLibraryRecord';
import {
  encodeBrainLibraryRecordForExchange,
  normalizeImportedBrainExchange,
} from '../../storage/brainLibraryExchange';
import { saveBrainLibrary } from '../../storage/brainLibraryStorage';

const serializeBrainLibrarySnapshot = (brains: BrainLibraryRecord[]): string =>
  JSON.stringify(brains);

interface UseBrainLibraryCoordinatorOptions {
  initialBrains: BrainLibraryRecord[];
  initialStatusMessage: string | null;
  worldRegistry: WorldRegistry;
  hostProfile: HostRuntimeProfile;
  visionCells: number;
  currentAgentId: string;
  currentDraftAgentRef: React.MutableRefObject<MatrixAgentDocument>;
  hasUnsavedDraftChanges: boolean;
  syncAgentParametersFromBrain: (document: MatrixAgentDocument) => void;
  onActivateBrain: (brain: BrainLibraryRecord) => void;
  onAdoptCreatedBrain: (brain: BrainLibraryRecord) => void;
  onRenameActiveBrainMetadata: (brainId: string, document: MatrixAgentDocument) => void;
  onDeleteActiveBrainFallback: (fallbackDocument: MatrixAgentDocument) => void;
}

export const useBrainLibraryCoordinator = ({
  initialBrains,
  initialStatusMessage,
  worldRegistry,
  hostProfile,
  visionCells,
  currentAgentId,
  currentDraftAgentRef,
  hasUnsavedDraftChanges,
  syncAgentParametersFromBrain,
  onActivateBrain,
  onAdoptCreatedBrain,
  onRenameActiveBrainMetadata,
  onDeleteActiveBrainFallback,
}: UseBrainLibraryCoordinatorOptions) => {
  const [brainLibrary, setBrainLibrary] = useState<BrainLibraryRecord[]>(initialBrains);
  const [activeBrainId, setActiveBrainId] = useState<string | null>(null);
  const [isBrainLibraryOpen, setIsBrainLibraryOpen] = useState(false);
  const [brainLibraryStatusMessage, setBrainLibraryStatusMessage] =
    useState<string | null>(initialStatusMessage);
  const persistedBrainLibrarySnapshotRef = useRef(
    serializeBrainLibrarySnapshot(initialBrains)
  );

  useEffect(() => {
    const nextSnapshot = serializeBrainLibrarySnapshot(brainLibrary);
    if (persistedBrainLibrarySnapshotRef.current === nextSnapshot) {
      return;
    }

    try {
      saveBrainLibrary(brainLibrary, worldRegistry);
      persistedBrainLibrarySnapshotRef.current = nextSnapshot;
      setBrainLibraryStatusMessage((currentMessage) =>
        currentMessage?.startsWith('Brain Library 保存失败') ? null : currentMessage
      );
    } catch (error) {
      setBrainLibraryStatusMessage(
        error instanceof Error ? error.message : 'Brain Library 保存失败。'
      );
    }
  }, [brainLibrary, worldRegistry]);

  const confirmUnsavedBrainReplacement = useCallback((): boolean => {
    if (!hasUnsavedDraftChanges) {
      return true;
    }

    return window.confirm(
      '当前 Brain 存在尚未保存或未安装的草稿改动。继续会丢失这些编辑内容，是否继续？'
    );
  }, [hasUnsavedDraftChanges]);

  /** 从任意文档（如神经系统模板物化产物）创建 brain、入库并激活；不动弹窗状态。 */
  const handleAdoptExternalBrain = useCallback(
    (name: string, document: MatrixAgentDocument) => {
      const nextBrain = createBrainLibraryItemFromAgent(name, document, worldRegistry);
      setBrainLibrary((currentLibrary) => [...currentLibrary, nextBrain]);
      setActiveBrainId(nextBrain.agent.metadata.id);
      syncAgentParametersFromBrain(nextBrain.agent);
      onAdoptCreatedBrain(nextBrain);
      return nextBrain;
    },
    [onAdoptCreatedBrain, syncAgentParametersFromBrain, worldRegistry]
  );

  const handleCreateBrainFromCurrent = useCallback(
    (name: string) => {
      handleAdoptExternalBrain(name, currentDraftAgentRef.current);
      setIsBrainLibraryOpen(true);
    },
    [currentDraftAgentRef, handleAdoptExternalBrain]
  );

  const handleSelectBrain = useCallback(
    (brainId: string): boolean => {
      if (!confirmUnsavedBrainReplacement()) {
        return false;
      }

      const selectedBrain = brainLibrary.find(
        (brain) => brain.agent.metadata.id === brainId
      );
      if (!selectedBrain) {
        return false;
      }

      setActiveBrainId(selectedBrain.agent.metadata.id);
      syncAgentParametersFromBrain(selectedBrain.agent);
      onActivateBrain(selectedBrain);
      return true;
    },
    [brainLibrary, confirmUnsavedBrainReplacement, onActivateBrain, syncAgentParametersFromBrain]
  );

  const handleImportBrain = useCallback(
    (name: string, payload: unknown) => {
      const existingIds = Array.from(
        new Set([
          ...brainLibrary.map((brain) => brain.agent.metadata.id),
          currentAgentId,
        ])
      );
      const nextBrain = normalizeImportedBrainExchange(payload, worldRegistry, {
        name,
        existingIds,
      });
      if (!nextBrain) {
        throw new Error('导入内容规范化失败。');
      }
      if (!confirmUnsavedBrainReplacement()) {
        return;
      }

      setBrainLibrary((currentLibrary) => [...currentLibrary, nextBrain]);
      setActiveBrainId(nextBrain.agent.metadata.id);
      syncAgentParametersFromBrain(nextBrain.agent);
      onActivateBrain(nextBrain);
    },
    [
      brainLibrary,
      confirmUnsavedBrainReplacement,
      currentAgentId,
      onActivateBrain,
      syncAgentParametersFromBrain,
      worldRegistry,
    ]
  );

  const handleExportBrain = useCallback(
    (brainId: string) => {
      const selectedBrain = brainLibrary.find(
        (brain) => brain.agent.metadata.id === brainId
      );
      if (!selectedBrain) {
        return;
      }

      const exportedPackage = encodeBrainLibraryRecordForExchange(selectedBrain);
      const blob = new Blob([JSON.stringify(exportedPackage, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${
        selectedBrain.agent.metadata.name || selectedBrain.agent.metadata.id
      }.json`;
      link.click();
      URL.revokeObjectURL(url);
    },
    [brainLibrary]
  );

  const handleRenameBrain = useCallback(
    (brainId: string, name: string) => {
      const nextLibrary = renameBrainLibraryItem(brainLibrary, brainId, name);
      setBrainLibrary(nextLibrary);
      if (brainId !== activeBrainId) {
        return;
      }

      const renamedActiveBrain = nextLibrary.find(
        (brain) => brain.agent.metadata.id === brainId
      );
      if (!renamedActiveBrain) {
        return;
      }

      onRenameActiveBrainMetadata(brainId, renamedActiveBrain.agent);
    },
    [activeBrainId, brainLibrary, onRenameActiveBrainMetadata]
  );

  const handleDeleteBrain = useCallback(
    (brainId: string) => {
      setBrainLibrary((currentLibrary) => deleteBrainLibraryItem(currentLibrary, brainId));
      if (activeBrainId !== brainId) {
        return;
      }

      const fallbackDocument = hostProfile.createSeedAgentDocument(visionCells, '当前 Agent');
      setActiveBrainId(null);
      onDeleteActiveBrainFallback(fallbackDocument);
    },
    [activeBrainId, hostProfile, onDeleteActiveBrainFallback, visionCells]
  );

  const handleDuplicateBrain = useCallback((brainId: string) => {
    setBrainLibrary((currentLibrary) => duplicateBrainLibraryItem(currentLibrary, brainId));
  }, []);

  const persistActiveBrainAgent = useCallback(
    (document: MatrixAgentDocument, updatedAt: string) => {
      if (!activeBrainId) {
        return;
      }

      setBrainLibrary((currentLibrary) =>
        upsertBrainLibraryItemAgent(
          currentLibrary,
          activeBrainId,
          document,
          worldRegistry,
          updatedAt
        )
      );
    },
    [activeBrainId, worldRegistry]
  );

  return {
    brainLibrary,
    activeBrainId,
    isBrainLibraryOpen,
    brainLibraryStatusMessage,
    openBrainLibrary: () => setIsBrainLibraryOpen(true),
    closeBrainLibrary: () => setIsBrainLibraryOpen(false),
    handleAdoptExternalBrain,
    handleCreateBrainFromCurrent,
    handleSelectBrain,
    handleImportBrain,
    handleExportBrain,
    handleRenameBrain,
    handleDeleteBrain,
    handleDuplicateBrain,
    persistActiveBrainAgent,
  };
};
