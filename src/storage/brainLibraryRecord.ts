import {
  MATRIX_AGENT_FORMAT_VERSION,
  MATRIX_AGENT_SCHEMA,
  cloneMatrixAgentDocument,
  validateMatrixDocument,
  type AgentMetadata,
  type MatrixAgentDocument,
  type WorldRegistry,
} from '../domain/brain';

export interface BrainLibraryRecord {
  agent: MatrixAgentDocument;
}

type AgentMetadataShape = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasOnlyKeys = (value: Record<string, unknown>, allowedKeys: readonly string[]): boolean =>
  Object.keys(value).every((key) => allowedKeys.includes(key));

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const createAgentLibraryId = (): string => `agent-${Date.now()}-${Math.random().toString(16).slice(2)}`;

const isCanonicalLayoutClusterState = (value: unknown): boolean =>
  isObject(value) &&
  hasOnlyKeys(value, ['kind']) &&
  (value.kind === 'E' || value.kind === 'I');

const isCanonicalLayoutNodeState = (value: unknown): boolean =>
  isObject(value) &&
  hasOnlyKeys(value, ['position', 'collapsed', 'cluster']) &&
  (value.position === undefined ||
    (isObject(value.position) &&
      hasOnlyKeys(value.position, ['x', 'y']) &&
      isFiniteNumber(value.position.x) &&
      isFiniteNumber(value.position.y))) &&
  (value.collapsed === undefined || typeof value.collapsed === 'boolean') &&
  (value.cluster === undefined || isCanonicalLayoutClusterState(value.cluster));

const isCanonicalAgentMetadataShape = (value: unknown): value is AgentMetadataShape =>
  isAgentMetadata(value) &&
  hasOnlyKeys(value, ['id', 'name', 'description', 'tags', 'createdAt', 'updatedAt']) &&
  ((value as { description?: unknown }).description === undefined ||
    typeof (value as { description?: unknown }).description === 'string') &&
  ((value as { tags?: unknown[] }).tags === undefined ||
    (Array.isArray((value as { tags?: unknown[] }).tags) &&
      ((value as { tags?: unknown[] }).tags ?? []).every((tag) => typeof tag === 'string')));

const isCanonicalChemParamsShape = (value: unknown): boolean =>
  isObject(value) &&
  hasOnlyKeys(value, ['tauRiseMs', 'tauDecayMs', 'delayMs', 'eExc', 'eInh']) &&
  isFiniteNumber(value.tauRiseMs) &&
  isFiniteNumber(value.tauDecayMs) &&
  isFiniteNumber(value.delayMs) &&
  isFiniteNumber(value.eExc) &&
  isFiniteNumber(value.eInh);

const isCanonicalMatrixShape = (matrix: unknown, size: number): boolean =>
  Array.isArray(matrix) &&
  matrix.length === size &&
  matrix.every(
    (row) => Array.isArray(row) && row.length === size && row.every((entry) => isFiniteNumber(entry))
  );

const isCanonicalNodeShape = (value: unknown): boolean => {
  if (!isObject(value) || typeof value.id !== 'string') {
    return false;
  }

  if (value.kind === 'neuron') {
    return (
      hasOnlyKeys(value, ['id', 'kind', 'label', 'params', 'initialState']) &&
      (value.label === undefined || typeof value.label === 'string') &&
      isObject(value.params) &&
      hasOnlyKeys(value.params, ['a', 'b', 'c', 'd', 'threshold']) &&
      isFiniteNumber(value.params.a) &&
      isFiniteNumber(value.params.b) &&
      isFiniteNumber(value.params.c) &&
      isFiniteNumber(value.params.d) &&
      isFiniteNumber(value.params.threshold) &&
      isObject(value.initialState) &&
      hasOnlyKeys(value.initialState, ['v', 'u']) &&
      isFiniteNumber(value.initialState.v) &&
      (value.initialState.u === undefined || isFiniteNumber(value.initialState.u))
    );
  }

  if (value.kind === 'input') {
    return (
      hasOnlyKeys(value, ['id', 'kind', 'label', 'source']) &&
      (value.label === undefined || typeof value.label === 'string') &&
      typeof value.source === 'string'
    );
  }

  if (value.kind === 'output') {
    return (
      hasOnlyKeys(value, ['id', 'kind', 'label', 'target', 'decayPerSecond']) &&
      (value.label === undefined || typeof value.label === 'string') &&
      typeof value.target === 'string' &&
      isFiniteNumber(value.decayPerSecond)
    );
  }

  return false;
};

const isCanonicalGroupShape = (value: unknown): boolean =>
  isObject(value) &&
  hasOnlyKeys(value, ['id', 'label', 'children']) &&
  typeof value.id === 'string' &&
  (value.label === undefined || typeof value.label === 'string') &&
  Array.isArray(value.children) &&
  value.children.every(
    (child) =>
      isObject(child) &&
      hasOnlyKeys(child, ['scope', 'nodeId']) &&
      (child.scope === 'neuron' || child.scope === 'signal' || child.scope === 'group') &&
      typeof child.nodeId === 'string'
  );

/**
 * 矩阵式 Agent 文档的 canonical 形状校验：只看键集与字段类型/有限性，
 * 语义合法性（矩阵条目约束、io 绑定、分组树）交给 validateMatrixDocument。
 */
const isCanonicalAgentShape = (agent: unknown): agent is MatrixAgentDocument => {
  if (!isObject(agent)) {
    return false;
  }

  if (!hasOnlyKeys(agent, ['schema', 'formatVersion', 'metadata', 'nodes', 'chem', 'gap', 'chemParams', 'groups', 'rootGroupId', 'layout'])) {
    return false;
  }

  if (agent.schema !== MATRIX_AGENT_SCHEMA || agent.formatVersion !== MATRIX_AGENT_FORMAT_VERSION) {
    return false;
  }

  if (!isCanonicalAgentMetadataShape(agent.metadata)) {
    return false;
  }

  if (
    !Array.isArray(agent.nodes) ||
    !agent.nodes.every((node) => isCanonicalNodeShape(node)) ||
    !isCanonicalMatrixShape(agent.chem, agent.nodes.length) ||
    !isCanonicalMatrixShape(agent.gap, agent.nodes.length) ||
    !isCanonicalChemParamsShape(agent.chemParams) ||
    !Array.isArray(agent.groups) ||
    !agent.groups.every((group) => isCanonicalGroupShape(group)) ||
    typeof agent.rootGroupId !== 'string'
  ) {
    return false;
  }

  if (agent.layout === undefined) {
    return true;
  }

  return (
    isObject(agent.layout) &&
    hasOnlyKeys(agent.layout, ['nodes']) &&
    isObject(agent.layout.nodes) &&
    Object.values(agent.layout.nodes).every((nodeState) => isCanonicalLayoutNodeState(nodeState))
  );
};

const cloneCanonicalAgent = (agent: MatrixAgentDocument): MatrixAgentDocument =>
  cloneMatrixAgentDocument(agent);

export const isAgentMetadata = (value: unknown): value is AgentMetadataShape =>
  isObject(value) &&
  typeof value.id === 'string' &&
  typeof value.name === 'string' &&
  typeof value.createdAt === 'string' &&
  typeof value.updatedAt === 'string';

export const isValidBrainLibraryAgentPayload = (
  agent: unknown,
  worldRegistry: WorldRegistry
): agent is MatrixAgentDocument =>
  isCanonicalAgentShape(agent) &&
  validateMatrixDocument(agent, worldRegistry).length === 0;

export const isBrainLibraryStoredRecord = (
  value: unknown,
  worldRegistry: WorldRegistry
): value is BrainLibraryRecord =>
  isObject(value) &&
  hasOnlyKeys(value, ['agent']) &&
  (value as { packageVersion?: unknown }).packageVersion === undefined &&
  (value as { metadata?: unknown }).metadata === undefined &&
  isValidBrainLibraryAgentPayload((value as { agent?: unknown }).agent, worldRegistry);

export const normalizeCanonicalBrainLibraryRecord = (
  agent: MatrixAgentDocument,
  metadataOverride?: AgentMetadata
): BrainLibraryRecord => {
  const metadata = metadataOverride ?? { ...agent.metadata };
  const normalizedAgent = cloneCanonicalAgent({
    ...agent,
    metadata,
  });

  return {
    agent: {
      ...normalizedAgent,
      metadata: { ...metadata },
    },
  };
};

const assertValidBrainLibraryAgent = (
  agent: MatrixAgentDocument,
  worldRegistry: WorldRegistry,
  context: string
): void => {
  if (!isCanonicalAgentShape(agent)) {
    throw new Error(`Brain Library ${context}失败：仅支持当前矩阵式 Agent 文档规范（${MATRIX_AGENT_SCHEMA}）。`);
  }

  const issues = validateMatrixDocument(agent, worldRegistry);
  if (issues.length === 0) {
    return;
  }

  throw new Error(
    `Brain Library ${context}失败：当前矩阵式 Agent 文档无效。${issues.map((issue) => issue.message).join(' | ')}`
  );
};

export const createBrainLibraryItemFromAgent = (
  name: string,
  agent: MatrixAgentDocument,
  worldRegistry: WorldRegistry
): BrainLibraryRecord => {
  assertValidBrainLibraryAgent(agent, worldRegistry, '保存');
  const timestamp = new Date().toISOString();
  return normalizeCanonicalBrainLibraryRecord(agent, {
    ...agent.metadata,
    id: createAgentLibraryId(),
    name: name.trim() || '未命名 Brain',
    createdAt: timestamp,
    updatedAt: timestamp,
  });
};

export const upsertBrainLibraryItemAgent = (
  brains: BrainLibraryRecord[],
  brainId: string,
  agent: MatrixAgentDocument,
  worldRegistry: WorldRegistry,
  updatedAt?: string
): BrainLibraryRecord[] => {
  assertValidBrainLibraryAgent(agent, worldRegistry, '写入');
  const nextUpdatedAt = updatedAt ?? new Date().toISOString();
  return brains.map((brain) =>
    brain.agent.metadata.id === brainId
      ? normalizeCanonicalBrainLibraryRecord(agent, {
          ...brain.agent.metadata,
          updatedAt: nextUpdatedAt,
        })
      : brain
  );
};

export const renameBrainLibraryItem = (
  brains: BrainLibraryRecord[],
  brainId: string,
  name: string
): BrainLibraryRecord[] =>
  brains.map((brain) => {
    if (brain.agent.metadata.id !== brainId) {
      return brain;
    }

    const updatedAt = new Date().toISOString();
    return normalizeCanonicalBrainLibraryRecord(brain.agent, {
      ...brain.agent.metadata,
      name,
      updatedAt,
    });
  });

export const deleteBrainLibraryItem = (brains: BrainLibraryRecord[], brainId: string): BrainLibraryRecord[] =>
  brains.filter((brain) => brain.agent.metadata.id !== brainId);

export const duplicateBrainLibraryItem = (brains: BrainLibraryRecord[], brainId: string): BrainLibraryRecord[] => {
  const sourceBrain = brains.find((brain) => brain.agent.metadata.id === brainId);
  if (!sourceBrain) {
    return brains;
  }

  const timestamp = new Date().toISOString();
  const duplicateId = createAgentLibraryId();

  return [
    ...brains,
    normalizeCanonicalBrainLibraryRecord(sourceBrain.agent, {
      ...sourceBrain.agent.metadata,
      id: duplicateId,
      name: `${sourceBrain.agent.metadata.name} 副本`,
      createdAt: timestamp,
      updatedAt: timestamp,
    }),
  ];
};
