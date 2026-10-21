import {
  reconcileMatrixDocumentVisionCells,
  type MatrixAgentDocument,
  type WorldRegistry,
} from '../domain/brain';
import type {
  MatrixGroup,
  MatrixNeuronSpec,
  MatrixNode,
} from '../domain/brain';
import {
  createDefaultWorldActionOutputAdapter,
  createMovementWorldControlCommandApplier,
  createVisionCellWorldInputSignalProvider,
  type MovementWorldControlBindings,
  type WorldActionOutputAdapter,
  type WorldControlCommandApplier,
  type WorldInputSignalProvider,
} from '../domain/world';

const INPUT_CHANNELS = ['R', 'G', 'B'] as const;
export const HOST_ROOT_GROUP_ID = 'root-group';
export const VISION_ACTION_MOVEMENT_BINDINGS: MovementWorldControlBindings = {
  turnLeft: 'turn-left',
  moveForward: 'move-forward',
  turnRight: 'turn-right',
};

export interface HostRuntimeProfile {
  worldRegistry: WorldRegistry;
  movementBindings: MovementWorldControlBindings;
  createSeedAgentDocument: (visionCells: number, name?: string) => MatrixAgentDocument;
  reconcileAgentDocument: (document: MatrixAgentDocument, visionCells: number) => MatrixAgentDocument;
  createInputSignalProvider: () => WorldInputSignalProvider;
  createOutputAdapter: () => WorldActionOutputAdapter;
  createCommandApplier: () => WorldControlCommandApplier;
}

const DEFAULT_CHEM_PARAMS = {
  tauRiseMs: 1,
  tauDecayMs: 5,
  delayMs: 0,
  eExc: 0,
  eInh: -70,
};

const SEED_NEURON_PARAMS = {
  a: 0.02,
  b: 0.2,
  c: -65,
  d: 8,
  threshold: 30,
};

const toSupportedActionTargets = (bindings: MovementWorldControlBindings): Set<string> =>
  new Set(Object.values(bindings).map((binding) => `action.${binding}`));

export const createVisionActionWorldRegistry = (
  movementBindings: MovementWorldControlBindings = VISION_ACTION_MOVEMENT_BINDINGS
): WorldRegistry => {
  const bodyInputSourcePattern = /^vision\.([RGB])\.(\d+)$/;
  const bodyOutputTargetPattern = /^action\.([a-z0-9-]+)$/;
  const supportedActionTargets = toSupportedActionTargets(movementBindings);
  const resolveInputBinding = (source: string) => {
    const match = source.match(bodyInputSourcePattern);
    if (!match) {
      return null;
    }

    const cellIndex = Number.parseInt(match[2], 10);
    return {
      source: `vision.${match[1]}.${cellIndex}`,
      worldPort: 'vision',
      cellIndex,
    };
  };
  const resolveOutputBinding = (target: string) => {
    const match = target.match(bodyOutputTargetPattern);
    const actionKind = match?.[1] ?? null;
    const normalizedTarget = actionKind ? `action.${actionKind}` : null;
    if (!normalizedTarget || !actionKind || !supportedActionTargets.has(normalizedTarget)) {
      return null;
    }

    return {
      target: normalizedTarget,
      worldPort: 'action',
      commandKind: actionKind,
    };
  };

  return {
    version: 1,
    inputs: [{ id: 'vision', direction: 'input', kind: 'vision-array', enumerable: true }],
    outputs: [{ id: 'action', direction: 'output', kind: 'action-map', enumerable: true }],
    resolveInputBinding,
    resolveOutputBinding,
  };
};

const createSeedMetadata = (name: string, timestamp: string, idSource: string) => ({
  id: idSource,
  name: name.trim() || '未命名 Agent',
  createdAt: timestamp,
  updatedAt: timestamp,
});

const createSeedNeuron = (id: string, label: string): MatrixNeuronSpec => ({
  id,
  kind: 'neuron',
  label,
  params: { ...SEED_NEURON_PARAMS },
  initialState: { v: -65 },
});

const createSeedInputNodes = (visionCells: number): MatrixNode[] =>
  Array.from({ length: Math.max(0, Math.floor(visionCells)) }).flatMap((_, cellIndex) =>
    INPUT_CHANNELS.map((channel) => ({
      id: `vision-${channel}-${cellIndex}`,
      kind: 'input' as const,
      source: `vision.${channel}.${cellIndex}`,
    }))
  );

const createSeedOutputNodes = (movementBindings: MovementWorldControlBindings): MatrixNode[] =>
  [movementBindings.turnLeft, movementBindings.moveForward, movementBindings.turnRight].map((action) => ({
    id: `output-${action}`,
    kind: 'output' as const,
    target: `action.${action}`,
    decayPerSecond: 4,
  }));

const createSeedChem = (
  nodes: MatrixNode[],
  visionCells: number,
  movementBindings: MovementWorldControlBindings
): number[][] => {
  const indexOf = new Map(nodes.map((node, index) => [node.id, index]));
  const chem = Array.from({ length: nodes.length }, () => Array.from({ length: nodes.length }, () => 0));
  const setEntry = (preId: string, postId: string, weight: number) => {
    const pre = indexOf.get(preId);
    const post = indexOf.get(postId);
    if (pre === undefined || post === undefined) {
      return;
    }
    chem[pre][post] = weight;
  };

  for (let cellIndex = 0; cellIndex < visionCells; cellIndex += 1) {
    setEntry(`vision-R-${cellIndex}`, 'neuron-1', 1);
    setEntry(`vision-G-${cellIndex}`, 'neuron-1', 0.75);
    setEntry(`vision-B-${cellIndex}`, 'neuron-2', 0.75);
  }

  setEntry('neuron-1', 'neuron-2', 0.5);
  setEntry('neuron-1', `output-${movementBindings.moveForward}`, 1);
  setEntry('neuron-2', `output-${movementBindings.turnLeft}`, 1);
  setEntry('neuron-2', `output-${movementBindings.turnRight}`, 1);

  return chem;
};

const createSeedGroups = (): MatrixGroup[] => [
  {
    id: HOST_ROOT_GROUP_ID,
    label: '默认神经元组',
    children: [
      { scope: 'neuron', nodeId: 'neuron-1' },
      { scope: 'neuron', nodeId: 'neuron-2' },
    ],
  },
];

const createSeedLayout = (
  visionCells: number,
  movementBindings: MovementWorldControlBindings
) => {
  const nodes: Record<string, { position?: { x: number; y: number }; collapsed?: boolean }> = {
    [HOST_ROOT_GROUP_ID]: {
      position: { x: 300, y: 200 },
    },
    'neuron-1': {
      position: { x: 50, y: 150 },
    },
    'neuron-2': {
      position: { x: 50, y: 250 },
    },
    [`output-${movementBindings.turnLeft}`]: {
      position: { x: 320, y: 160 },
    },
    [`output-${movementBindings.moveForward}`]: {
      position: { x: 320, y: 230 },
    },
    [`output-${movementBindings.turnRight}`]: {
      position: { x: 320, y: 300 },
    },
  };

  for (const [channelIndex, channel] of INPUT_CHANNELS.entries()) {
    for (let cellIndex = 0; cellIndex < visionCells; cellIndex += 1) {
      nodes[`vision-${channel}-${cellIndex}`] = {
        position: {
          x: -260,
          y: 60 + cellIndex * 18 + channelIndex * Math.max(visionCells, 1) * 22,
        },
      };
    }
  }

  return { nodes };
};

export const createVisionActionSeedAgentDocument = (
  visionCells: number = 36,
  name: string = '当前 Agent',
  movementBindings: MovementWorldControlBindings = VISION_ACTION_MOVEMENT_BINDINGS
): MatrixAgentDocument => {
  const normalizedVisionCells = Math.max(0, Math.floor(visionCells));
  const timestamp = new Date().toISOString();
  const idSource =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `agent-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const nodes: MatrixNode[] = [
    createSeedNeuron('neuron-1', '神经元1'),
    createSeedNeuron('neuron-2', '神经元2'),
    ...createSeedInputNodes(normalizedVisionCells),
    ...createSeedOutputNodes(movementBindings),
  ];

  return {
    schema: 'neuralsoup.matrix-agent',
    formatVersion: 1,
    metadata: createSeedMetadata(name, timestamp, idSource),
    nodes,
    chem: createSeedChem(nodes, normalizedVisionCells, movementBindings),
    gap: Array.from({ length: nodes.length }, () => Array.from({ length: nodes.length }, () => 0)),
    chemParams: { ...DEFAULT_CHEM_PARAMS },
    groups: createSeedGroups(),
    rootGroupId: HOST_ROOT_GROUP_ID,
    layout: createSeedLayout(normalizedVisionCells, movementBindings),
  };
};

export const createVisionActionInputSignalProvider = createVisionCellWorldInputSignalProvider;

export const createVisionActionOutputAdapter = () =>
  createDefaultWorldActionOutputAdapter(VISION_ACTION_MOVEMENT_BINDINGS);

export const createVisionActionCommandApplier = () =>
  createMovementWorldControlCommandApplier(VISION_ACTION_MOVEMENT_BINDINGS);

export const createVisionActionHostProfile = (
  movementBindings: MovementWorldControlBindings = VISION_ACTION_MOVEMENT_BINDINGS
): HostRuntimeProfile => {
  const worldRegistry = createVisionActionWorldRegistry(movementBindings);

  return {
    worldRegistry,
    movementBindings,
    createSeedAgentDocument: (visionCells, name = '当前 Agent') =>
      createVisionActionSeedAgentDocument(visionCells, name, movementBindings),
    reconcileAgentDocument: (document, visionCells) =>
      reconcileMatrixDocumentVisionCells(document, visionCells, worldRegistry),
    createInputSignalProvider: createVisionActionInputSignalProvider,
    createOutputAdapter: () => createDefaultWorldActionOutputAdapter(movementBindings),
    createCommandApplier: () => createMovementWorldControlCommandApplier(movementBindings),
  };
};

export const VISION_ACTION_HOST_PROFILE = createVisionActionHostProfile();
