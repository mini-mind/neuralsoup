import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentController } from '../../src/engine/AgentController';
import { VisionSystem } from '../../src/engine/VisionSystem';
import { WorldManager } from '../../src/engine/WorldManager';
import { CollisionDetector } from '../../src/engine/CollisionDetector';
import { SimulationSession } from '../../src/runtime/SimulationSession';
import {
  type WorldControlCommand,
} from '../../src/domain/world';
import {
  compileMatrixDocument,
  createMatrixProgramRuntimeState,
  stepMatrixProgram,
  summarizeMatrixDocument,
  type MatrixAgentDocument,
} from '../../src/domain/brain';
import {
  VISION_ACTION_HOST_PROFILE,
  createVisionActionSeedAgentDocument,
  createVisionActionCommandApplier,
  createVisionActionInputSignalProvider,
  createVisionActionOutputAdapter,
  createVisionActionWorldRegistry,
  VISION_ACTION_MOVEMENT_BINDINGS,
} from '../../src/host';
import type { AgentRuntimeStatus } from '../../src/types/agentRuntime';
import type { Agent, VisionCell } from '../../src/types/simulation';
import {
  expectMainAgent,
  expectMainAgentProgramInstalled,
  expectKeyboardModeControlsMainAgentOnly,
} from '../helpers/sessionControlAssertions';

const WORLD_REGISTRY = createVisionActionWorldRegistry();

const createSimulationSession = (
  agentController: AgentController = new AgentController(
    createVisionActionOutputAdapter(),
    createVisionActionInputSignalProvider(),
    createVisionActionCommandApplier(),
    VISION_ACTION_MOVEMENT_BINDINGS
  )
) =>
  new SimulationSession({
    visionSystem: new VisionSystem(),
    agentController,
    worldManager: new WorldManager(1600, 1200),
    collisionDetector: new CollisionDetector(),
    worldRegistry: WORLD_REGISTRY,
    createInitialAgentDocument: (visionCells) => createVisionActionSeedAgentDocument(visionCells, '默认 Agent'),
    reconcileAgentDocumentToWorld: VISION_ACTION_HOST_PROFILE.reconcileAgentDocument,
  });

const createSeedDocumentForSession = (session: SimulationSession): MatrixAgentDocument =>
  createVisionActionSeedAgentDocument(expectMainAgent(session).visionCells.length, '默认 Agent');

/** 同步置换节点顺序：两张矩阵按同一置换重排行列，结构语义不变。 */
const permuteDocumentNodes = (document: MatrixAgentDocument, permutation: number[]): MatrixAgentDocument => ({
  ...document,
  nodes: permutation.map((index) => document.nodes[index]),
  chem: permutation.map((rowIndex) => permutation.map((colIndex) => document.chem[rowIndex][colIndex])),
  gap: permutation.map((rowIndex) => permutation.map((colIndex) => document.gap[rowIndex][colIndex])),
});

type LegacyVisualInputAgent = Agent & {
  visualInput?: number[];
};

function createAgent(overrides: Partial<LegacyVisualInputAgent> = {}): LegacyVisualInputAgent {
  return {
    id: overrides.id ?? 0,
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    angle: overrides.angle ?? 0,
    velocity: overrides.velocity ?? { x: 0, y: 0 },
    health: overrides.health ?? 100,
    energy: overrides.energy ?? 100,
    visionCells: overrides.visionCells ?? [],
    visualInput: overrides.visualInput,
    motivation: overrides.motivation ?? 0,
    stress: overrides.stress ?? 0.5,
    homeostasis: overrides.homeostasis ?? 0.5,
    totalReward: overrides.totalReward ?? 0,
    collisionCount: overrides.collisionCount ?? 0,
  };
}

function createVisionCells(
  count: number,
  color: { r: number; g: number; b: number } = { r: 0, g: 0, b: 0 }
): VisionCell[] {
  return Array.from({ length: count }, () => ({
    angle: 0,
    x: 0,
    y: 0,
    color: { ...color },
    closestDistance: Infinity,
  }));
}

const createWhiteVisionInputMap = (visionCellCount: number): Record<string, number> =>
  Object.fromEntries(
    Array.from({ length: visionCellCount }).flatMap((_cell, cellIndex) => [
      [`vision.R.${cellIndex}`, 1],
      [`vision.G.${cellIndex}`, 1],
      [`vision.B.${cellIndex}`, 1],
    ])
  );

test('keyboard policy moves forward and cancels opposite turns', () => {
  const controller = new AgentController(
    createVisionActionOutputAdapter(),
    createVisionActionInputSignalProvider(),
    createVisionActionCommandApplier(),
    VISION_ACTION_MOVEMENT_BINDINGS
  );

  const forwardAgent = createAgent();
  controller.updateAgent(forwardAgent, 1, {
    controlMode: 'keyboard',
    keyboardInputState: {
      turnLeft: false,
      moveForward: true,
      turnRight: false,
    },
  });

  assert.equal(forwardAgent.velocity.x, 60);
  assert.equal(forwardAgent.velocity.y, 0);
  assert.equal(forwardAgent.x, 60);
  assert.equal(forwardAgent.angle, 0);

  const cancelTurnAgent = createAgent();
  controller.updateAgent(cancelTurnAgent, 1, {
    controlMode: 'keyboard',
    keyboardInputState: {
      turnLeft: true,
      moveForward: false,
      turnRight: true,
    },
  });

  assert.equal(cancelTurnAgent.angle, 0);
  assert.equal(cancelTurnAgent.velocity.x, 0);
  assert.equal(cancelTurnAgent.velocity.y, 0);
});

test('simulation session owns main-agent control mode and preserves it across reset', () => {
  const agentController = new AgentController(
    createVisionActionOutputAdapter(),
    createVisionActionInputSignalProvider(),
    createVisionActionCommandApplier(),
    VISION_ACTION_MOVEMENT_BINDINGS
  );
  const session = createSimulationSession(agentController);

  session.initialize();
  expectMainAgent(session);
  assert.equal(session.getControlMode(), 'keyboard');
  expectKeyboardModeControlsMainAgentOnly(session);

  session.setControlMode('snn');
  expectMainAgentProgramInstalled(session);

  session.reset();
  expectMainAgentProgramInstalled(session);
  assert.equal(session.getControlMode(), 'snn');
});

test('simulation session keeps main-agent runtime status aligned across mode switches and vision-cell updates', () => {
  const agentController = new AgentController(
    createVisionActionOutputAdapter(),
    createVisionActionInputSignalProvider(),
    createVisionActionCommandApplier(),
    VISION_ACTION_MOVEMENT_BINDINGS
  );
  const visionSystem = new VisionSystem();
  const session = new SimulationSession({
    visionSystem,
    agentController,
    worldManager: new WorldManager(1600, 1200),
    collisionDetector: new CollisionDetector(),
    worldRegistry: WORLD_REGISTRY,
    createInitialAgentDocument: (visionCells) => createVisionActionSeedAgentDocument(visionCells, '默认 Agent'),
    reconcileAgentDocumentToWorld: VISION_ACTION_HOST_PROFILE.reconcileAgentDocument,
  });

  session.initialize();
  const mainAgent = expectMainAgentProgramInstalled(session);

  session.setControlMode('snn');
  let runtimeStatus: AgentRuntimeStatus = session.getAgentRuntimeStatus();
  assert.equal(runtimeStatus.state, 'applied');
  assert.equal(runtimeStatus.appliedSummary.inputSignalCount, mainAgent.visionCells.length * 3);

  session.setControlMode('keyboard');
  session.updateAgentParameters({ visionCells: 24 });
  assert.equal(expectMainAgent(session).visionCells.length, 24);
  runtimeStatus = session.getAgentRuntimeStatus();
  assert.equal(runtimeStatus.state, 'applied');
  assert.deepEqual(runtimeStatus.appliedSummary, summarizeMatrixDocument(createVisionActionSeedAgentDocument(24)));
  assert.equal(runtimeStatus.appliedSummary.inputSignalCount, 72);
  assert.equal(runtimeStatus.appliedSummary.chemEdgeCount, 76);

  session.setControlMode('snn');
  session.updateAgentParameters({ visionCells: 18 });
  assert.equal(expectMainAgent(session).visionCells.length, 18);
  runtimeStatus = session.getAgentRuntimeStatus();
  assert.equal(runtimeStatus.state, 'applied');
  assert.deepEqual(runtimeStatus.appliedSummary, summarizeMatrixDocument(createVisionActionSeedAgentDocument(18)));
  assert.equal(runtimeStatus.appliedSummary.inputSignalCount, 54);

  const agent = createAgent({
    id: mainAgent.id,
    visionCells: createVisionCells(mainAgent.visionCells.length),
  });

  agentController.updateAgent(agent, 1, {
    controlMode: 'snn',
    keyboardInputState: {
      turnLeft: false,
      moveForward: false,
      turnRight: false,
    },
  });

  assert.equal(Number.isFinite(agent.velocity.x), true);
  assert.equal(Number.isFinite(agent.velocity.y), true);
  assert.equal(agent.x, 0);
  assert.equal(agent.y, 0);
});

test('default world action adapter consumes bound runtime command kinds', () => {
  const controller = new AgentController(
    createVisionActionOutputAdapter(),
    createVisionActionInputSignalProvider(),
    createVisionActionCommandApplier(),
    VISION_ACTION_MOVEMENT_BINDINGS
  );
  const session = createSimulationSession(controller);

  session.initialize();
  session.setControlMode('snn');
  const mainAgent = expectMainAgent(session);

  const program = compileMatrixDocument(createSeedDocumentForSession(session), WORLD_REGISTRY);
  let state = createMatrixProgramRuntimeState(program);
  let latchedMoveForward = false;
  for (let tick = 0; tick < 500; tick += 1) {
    const result = stepMatrixProgram(program, createWhiteVisionInputMap(mainAgent.visionCells.length), state, 1 / 1000, tick);
    state = result.runtimeState;
    if ((result.outputsByTarget['action.move-forward'] ?? 0) > 0.5) {
      latchedMoveForward = true;
      break;
    }
  }

  assert.equal(latchedMoveForward, true);
  assert.equal(
    program.outputPortsByCol.size > 0 &&
      [...program.outputPortsByCol.values()].some(
        (port) => port.worldPort === 'action' && port.commandKind === VISION_ACTION_MOVEMENT_BINDINGS.moveForward
      ),
    true
  );

  const controlledAgent = createAgent({
    id: mainAgent.id,
    visionCells: createVisionCells(mainAgent.visionCells.length, { r: 1, g: 1, b: 1 }),
  });
  for (let tick = 0; tick < 50; tick += 1) {
    controller.updateAgent(controlledAgent, 0.01, {
      controlMode: 'snn',
      keyboardInputState: {
        turnLeft: false,
        moveForward: false,
        turnRight: false,
      },
    });
  }

  assert.equal(Number.isFinite(controlledAgent.velocity.x), true);
  assert.equal(Number.isFinite(controlledAgent.velocity.y), true);
  assert.equal(controlledAgent.velocity.x > 0, true);
});

test('agent controller consumes runtime outputs through the injected world action adapter', () => {
  const adapterCalls: Array<Array<{
    id: string;
    target: string;
    normalizedTarget: string;
    worldPort: string;
    commandKind: string;
    value: number;
  }>> = [];
  const controller = new AgentController({
    resolve(outputSignals) {
      adapterCalls.push(outputSignals.map((signal) => ({ ...signal })));
      return outputSignals
        .filter((signal) => signal.commandKind === 'move-forward' && signal.value > 0.5)
        .map((signal) => ({ kind: signal.commandKind, value: signal.value }) as WorldControlCommand);
    },
  }, createVisionActionInputSignalProvider(), createVisionActionCommandApplier(), VISION_ACTION_MOVEMENT_BINDINGS);
  const session = createSimulationSession(controller);

  session.initialize();
  session.setControlMode('snn');
  const mainAgent = expectMainAgent(session);

  const controlledAgent = createAgent({
    id: mainAgent.id,
    visionCells: createVisionCells(mainAgent.visionCells.length, { r: 1, g: 1, b: 1 }),
  });

  for (let tick = 0; tick < 50; tick += 1) {
    controller.updateAgent(controlledAgent, 0.01, {
      controlMode: 'snn',
      keyboardInputState: {
        turnLeft: false,
        moveForward: false,
        turnRight: false,
      },
    });
  }

  assert.equal(adapterCalls.length, 50);
  assert.equal(
    adapterCalls.some((signals) =>
      signals.some(
        (signal) =>
          signal.commandKind === VISION_ACTION_MOVEMENT_BINDINGS.moveForward &&
          signal.worldPort === 'action' &&
          typeof signal.value === 'number'
      )
    ),
    true
  );
  assert.equal(controlledAgent.velocity.x > 0, true);
});

test('default world action adapter only projects host-supported movement action targets', () => {
  const adapter = createVisionActionOutputAdapter();

  assert.deepEqual(
    adapter.resolve([
      {
        id: 'turn-left',
        target: 'action.turn-left',
        normalizedTarget: 'action.turn-left',
        worldPort: 'action',
        commandKind: 'turn-left',
        value: 0.25,
      },
      {
        id: 'move-forward',
        target: 'action.move-forward',
        normalizedTarget: 'action.move-forward',
        worldPort: 'action',
        commandKind: 'move-forward',
        value: 0.75,
      },
      {
        id: 'turn-right',
        target: 'action.turn-right',
        normalizedTarget: 'action.turn-right',
        worldPort: 'action',
        commandKind: 'turn-right',
        value: 0.5,
      },
      {
        id: 'strafe-left',
        target: 'action.strafe-left',
        normalizedTarget: 'action.strafe-left',
        worldPort: 'action',
        commandKind: 'strafe-left',
        value: 1,
      },
      {
        id: 'other-port',
        target: 'thruster.forward',
        normalizedTarget: 'thruster.forward',
        worldPort: 'thruster',
        commandKind: 'move-forward',
        value: 1,
      },
    ]),
    [
      { kind: 'turn-left', value: 0.25 },
      { kind: 'move-forward', value: 0.75 },
      { kind: 'turn-right', value: 0.5 },
    ] satisfies WorldControlCommand[]
  );
});

test('snn keyboard override keeps stepping runtime state while overriding applied movement commands', () => {
  const controller = new AgentController(
    createVisionActionOutputAdapter(),
    createVisionActionInputSignalProvider(),
    createVisionActionCommandApplier(),
    VISION_ACTION_MOVEMENT_BINDINGS
  );
  const session = createSimulationSession(controller);

  session.initialize();
  session.setControlMode('snn');
  const mainAgent = expectMainAgentProgramInstalled(session);
  const controlledAgent = createAgent({
    id: mainAgent.id,
    visionCells: createVisionCells(mainAgent.visionCells.length, { r: 1, g: 1, b: 1 }),
  });

  let observedOutputActive = false;
  for (let tick = 0; tick < 50; tick += 1) {
    controller.updateAgent(controlledAgent, 0.01, {
      controlMode: 'snn',
      keyboardInputState: {
        turnLeft: false,
        moveForward: true,
        turnRight: false,
      },
    });
    if (controller.getActiveLeafNodeIds(mainAgent.id).includes('output-move-forward')) {
      observedOutputActive = true;
      break;
    }
  }

  assert.equal(observedOutputActive, true);
  assert.equal(controlledAgent.velocity.x, 60);
  assert.equal(controlledAgent.velocity.y, 0);
  assert.equal(controller.getActiveLeafNodeIds(mainAgent.id).length > 0, true);
  assert.equal(controller.getActiveLeafNodeIds(mainAgent.id).includes('output-move-forward'), true);
});

test('vision-cell world input provider ignores non-canonical visualInput and only uses visionCells as source of truth', () => {
  const provider = createVisionActionInputSignalProvider();
  const agent = createAgent({
    visionCells: createVisionCells(2, { r: 0.1, g: 0.2, b: 0.3 }),
    visualInput: [1, 1, 1, 1, 1, 1],
  });

  assert.deepEqual(provider.resolve(agent), {
    'vision.R.0': 0.1,
    'vision.G.0': 0.2,
    'vision.B.0': 0.3,
    'vision.R.1': 0.1,
    'vision.G.1': 0.2,
    'vision.B.1': 0.3,
  });
});

test('invalid install keeps the last successfully applied runtime summary', () => {
  const session = createSimulationSession();

  session.initialize();
  const appliedSummary = session.getAgentRuntimeStatus().appliedSummary;
  const currentDocument = createSeedDocumentForSession(session);
  const invalidDocument: MatrixAgentDocument = {
    ...currentDocument,
    nodes: currentDocument.nodes.map((node) =>
      node.kind === 'output' ? { ...node, target: 'action.strafe-left' } : node
    ),
  };

  const runtimeStatus = session.setAgentDocument(invalidDocument);

  assert.equal(runtimeStatus.state, 'invalid');
  assert.deepEqual(runtimeStatus.appliedSummary, appliedSummary);
  assert.equal(
    runtimeStatus.issues.some((issue) => issue.code === 'invalid-io-binding'),
    true
  );
  assert.equal(session.getRuntimeProgramSnapshot().appliedSummary, runtimeStatus.appliedSummary);
});

test('runtime summary counts remain stable when matrix node order changes', () => {
  const session = createSimulationSession();

  session.initialize();
  const seedDocument = createSeedDocumentForSession(session);
  const baselineRuntimeStatus = session.setAgentDocument(seedDocument);
  assert.equal(baselineRuntimeStatus.state, 'applied');

  const permutation = seedDocument.nodes.map((_node, index) => seedDocument.nodes.length - 1 - index);
  const reorderedDocument = permuteDocumentNodes(seedDocument, permutation);
  const reorderedRuntimeStatus = session.setAgentDocument(reorderedDocument);
  assert.equal(reorderedRuntimeStatus.state, 'applied');
  assert.deepEqual(reorderedRuntimeStatus.appliedSummary, baselineRuntimeStatus.appliedSummary);

  const programSnapshot = session.getRuntimeProgramSnapshot();
  assert.equal(programSnapshot.appliedAgentDocument.nodes.length, reorderedDocument.nodes.length);
  assert.equal(programSnapshot.appliedAgentDocument.metadata.id, reorderedDocument.metadata.id);
  assert.deepEqual(programSnapshot.appliedSummary, baselineRuntimeStatus.appliedSummary);
});
