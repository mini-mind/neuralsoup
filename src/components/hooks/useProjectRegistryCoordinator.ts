import { useCallback, useEffect, useRef, useState } from 'react';
import type { MatrixAgentDocument } from '../../domain/brain';
import type { BrainLibraryRecord } from '../../storage/brainLibraryRecord';
import {
  type ProjectRecord,
  createProjectRecord,
  deleteProjectRecord,
  loadProjectRegistryWithStatus,
  pruneDanglingProjectRecords,
  saveProjectRegistry,
  touchProjectRecord,
  upsertProjectRecord,
} from '../../storage/projectRegistryStorage';

/** 当前激活项目的会话锚点：刷新后据此回到上次项目，清空则回启动器。 */
const ACTIVE_PROJECT_STORAGE_KEY = 'neuralsoup.project-registry.v1.active';

/**
 * 项目注册表协调器：管理项目列表、激活项目与注册表持久化。
 * 项目的 agent 真源在 Brain Library（brainId 引用）；创建项目时由
 * 注入的 adoptBrainFromDocument 完成模板物化 → 入库 → 激活，再登记项目记录。
 */

interface UseProjectRegistryCoordinatorOptions {
  /** 现存 brain id 集，加载时用于剪掉悬空项目引用。 */
  existingBrainIds: ReadonlySet<string>;
  /** 模板物化文档 → 入库并激活，返回 brain 记录。 */
  adoptBrainFromDocument: (name: string, document: MatrixAgentDocument) => BrainLibraryRecord;
  /** 按 brainId 激活已入库的 brain（项目打开时）。 */
  activateBrainById: (brainId: string) => boolean;
}

export const useProjectRegistryCoordinator = ({
  existingBrainIds,
  adoptBrainFromDocument,
  activateBrainById,
}: UseProjectRegistryCoordinatorOptions) => {
  const initialLoad = useRef(loadProjectRegistryWithStatus()).current;
  const [projects, setProjects] = useState<ProjectRecord[]>(() => {
    const { projects: loaded } = pruneDanglingProjectRecords(
      initialLoad.projects,
      existingBrainIds
    );
    return loaded;
  });
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => {
    if (typeof window === 'undefined') {
      return null;
    }
    const storedId = window.localStorage.getItem(ACTIVE_PROJECT_STORAGE_KEY);
    return storedId && storedId.length > 0 ? storedId : null;
  });
  const [statusMessage, setStatusMessage] = useState<string | null>(
    initialLoad.status.state === 'recovered' ? initialLoad.status.message : null
  );
  const persistedSnapshotRef = useRef(JSON.stringify(projects));

  useEffect(() => {
    const nextSnapshot = JSON.stringify(projects);
    if (persistedSnapshotRef.current === nextSnapshot) {
      return;
    }
    saveProjectRegistry(projects);
    persistedSnapshotRef.current = nextSnapshot;
  }, [projects]);

  // 持久化当前项目选择：刷新后回到上次项目而不是启动器。
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    if (activeProjectId === null) {
      window.localStorage.removeItem(ACTIVE_PROJECT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, activeProjectId);
    }
  }, [activeProjectId]);

  // 挂载时恢复上次项目：项目记录或其 brain 已不存在时保持工作区并回落
  // 默认 Agent（不踢回启动器），用户可从工具栏主动返回项目列表。
  const restoreAttemptedRef = useRef(false);
  useEffect(() => {
    if (restoreAttemptedRef.current) {
      return;
    }
    restoreAttemptedRef.current = true;
    if (activeProjectId === null) {
      return;
    }
    const project = projects.find((candidate) => candidate.id === activeProjectId);
    if (!project) {
      setStatusMessage('上次打开的项目已不存在，已回落到默认 Agent。');
      return;
    }
    if (!activateBrainById(project.brainId)) {
      setStatusMessage(`项目 "${project.name}" 引用的 Brain 已不存在，已回落到默认 Agent。`);
    }
    // 挂载单次恢复；后续切换由 handleSelectProject 显式驱动。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreateProject = useCallback(
    (options: {
      name: string;
      worldEnvironmentId: string;
      agentTemplateId: string;
      templateDocument: MatrixAgentDocument;
    }) => {
      const brain = adoptBrainFromDocument(options.name, options.templateDocument);
      const record = createProjectRecord({
        name: options.name,
        worldEnvironmentId: options.worldEnvironmentId,
        agentTemplateId: options.agentTemplateId,
        brainId: brain.agent.metadata.id,
      });
      setProjects((current) => upsertProjectRecord(current, record));
      setActiveProjectId(record.id);
      setStatusMessage(null);
      return record;
    },
    [adoptBrainFromDocument]
  );

  const handleSelectProject = useCallback(
    (project: ProjectRecord) => {
      if (!activateBrainById(project.brainId)) {
        setStatusMessage(`项目 "${project.name}" 引用的 Brain 已不存在，项目无法打开。`);
        return false;
      }
      setActiveProjectId(project.id);
      setProjects((current) =>
        upsertProjectRecord(current, touchProjectRecord(project))
      );
      setStatusMessage(null);
      return true;
    },
    [activateBrainById]
  );

  const handleDeleteProject = useCallback((projectId: string) => {
    setProjects((current) => {
      const next = deleteProjectRecord(current, projectId);
      return next === current ? current : next;
    });
    setActiveProjectId((currentId) => (currentId === projectId ? null : currentId));
  }, []);

  const handleExitToLauncher = useCallback(() => {
    setActiveProjectId(null);
  }, []);

  const activeProject = projects.find((project) => project.id === activeProjectId) ?? null;

  return {
    projects,
    activeProject,
    activeProjectId,
    statusMessage,
    handleCreateProject,
    handleSelectProject,
    handleDeleteProject,
    handleExitToLauncher,
  };
};
