/**
 * 项目注册表：项目 = {名称, 世界环境, 神经系统模板, 引用的 brainId}。
 * 项目不内嵌 agent 文档——agent 唯一真源在 Brain Library，项目只持有 brainId 引用，
 * 避免"项目内嵌文档 vs 库文档"的双真源漂移。存 localStorage，接 Python 后端后迁到文件系统。
 */

export const PROJECT_REGISTRY_STORAGE_KEY = 'neuralsoup.project-registry.v1';
export const PROJECT_REGISTRY_CORRUPT_STORAGE_KEY = 'neuralsoup.project-registry.v1.corrupt';

export interface ProjectRecord {
  id: string;
  name: string;
  worldEnvironmentId: string;
  agentTemplateId: string;
  brainId: string;
  createdAt: string;
  updatedAt: string;
}

interface ProjectRegistryEnvelope {
  storageVersion: 1;
  savedAt: string;
  projects: ProjectRecord[];
}

export type ProjectRegistryLoadStatus =
  | { state: 'ok'; message: null }
  | { state: 'empty'; message: null }
  | { state: 'recovered'; message: string };

export interface ProjectRegistryLoadResult {
  projects: ProjectRecord[];
  status: ProjectRegistryLoadStatus;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasOnlyKeys = (value: Record<string, unknown>, allowedKeys: readonly string[]): boolean =>
  Object.keys(value).every((key) => allowedKeys.includes(key));

const isProjectRecord = (value: unknown): value is ProjectRecord =>
  isObject(value) &&
  hasOnlyKeys(value, ['id', 'name', 'worldEnvironmentId', 'agentTemplateId', 'brainId', 'createdAt', 'updatedAt']) &&
  typeof value.id === 'string' &&
  value.id.length > 0 &&
  typeof value.name === 'string' &&
  value.name.length > 0 &&
  typeof value.worldEnvironmentId === 'string' &&
  typeof value.agentTemplateId === 'string' &&
  typeof value.brainId === 'string' &&
  typeof value.createdAt === 'string' &&
  typeof value.updatedAt === 'string';

const isProjectRegistryEnvelope = (value: unknown): value is ProjectRegistryEnvelope =>
  isObject(value) &&
  hasOnlyKeys(value, ['storageVersion', 'savedAt', 'projects']) &&
  value.storageVersion === 1 &&
  typeof value.savedAt === 'string' &&
  Array.isArray(value.projects) &&
  value.projects.every((project) => isProjectRecord(project));

const backupCorruptRegistry = (rawValue: string): void => {
  try {
    window.localStorage.setItem(
      PROJECT_REGISTRY_CORRUPT_STORAGE_KEY,
      JSON.stringify({ recoveredAt: new Date().toISOString(), rawValue })
    );
  } catch {
    // 隔离备份失败时仍要移除损坏载荷，避免每次加载都解析失败。
  }
  window.localStorage.removeItem(PROJECT_REGISTRY_STORAGE_KEY);
};

export const loadProjectRegistryWithStatus = (): ProjectRegistryLoadResult => {
  if (typeof window === 'undefined') {
    return { projects: [], status: { state: 'empty', message: null } };
  }

  const rawValue = window.localStorage.getItem(PROJECT_REGISTRY_STORAGE_KEY);
  if (!rawValue) {
    return { projects: [], status: { state: 'empty', message: null } };
  }

  try {
    const parsed: unknown = JSON.parse(rawValue);
    if (isProjectRegistryEnvelope(parsed)) {
      return { projects: parsed.projects, status: { state: 'ok', message: null } };
    }
  } catch {
    // 落入下方的损坏隔离路径。
  }

  backupCorruptRegistry(rawValue);
  return {
    projects: [],
    status: {
      state: 'recovered',
      message: '项目注册表格式无效，已隔离损坏数据并重置为空。',
    },
  };
};

export const saveProjectRegistry = (projects: ProjectRecord[]): void => {
  if (typeof window === 'undefined') {
    return;
  }

  const envelope: ProjectRegistryEnvelope = {
    storageVersion: 1,
    savedAt: new Date().toISOString(),
    projects,
  };
  window.localStorage.setItem(PROJECT_REGISTRY_STORAGE_KEY, JSON.stringify(envelope));
};

const createProjectId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `project-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const createProjectRecord = (options: {
  name: string;
  worldEnvironmentId: string;
  agentTemplateId: string;
  brainId: string;
}): ProjectRecord => {
  const timestamp = new Date().toISOString();
  return {
    id: createProjectId(),
    name: options.name.trim() || '未命名项目',
    worldEnvironmentId: options.worldEnvironmentId,
    agentTemplateId: options.agentTemplateId,
    brainId: options.brainId,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
};

export const upsertProjectRecord = (
  projects: ProjectRecord[],
  record: ProjectRecord
): ProjectRecord[] => {
  const existing = projects.findIndex((project) => project.id === record.id);
  if (existing < 0) {
    return [...projects, record];
  }
  return projects.map((project) => (project.id === record.id ? record : project));
};

export const touchProjectRecord = (record: ProjectRecord): ProjectRecord => ({
  ...record,
  updatedAt: new Date().toISOString(),
});

export const deleteProjectRecord = (projects: ProjectRecord[], projectId: string): ProjectRecord[] =>
  projects.filter((project) => project.id !== projectId);

/** 传入 brain library 的可用 id 集，剪掉指向已不存在 brain 的悬空项目。 */
export const pruneDanglingProjectRecords = (
  projects: ProjectRecord[],
  existingBrainIds: ReadonlySet<string>
): { projects: ProjectRecord[]; prunedIds: string[] } => {
  const prunedIds = projects
    .filter((project) => !existingBrainIds.has(project.brainId))
    .map((project) => project.id);
  if (prunedIds.length === 0) {
    return { projects, prunedIds: [] };
  }
  const prunedSet = new Set(prunedIds);
  return { projects: projects.filter((project) => !prunedSet.has(project.id)), prunedIds };
};
