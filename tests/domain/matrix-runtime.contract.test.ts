import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileMatrixDocument,
  createMatrixProgramRuntimeState,
  MatrixValidationError,
  stepMatrixProgram,
  summarizeMatrixDocument,
  validateMatrixDocument,
  collectMatrixDocumentIssues,
  appendMatrixNode,
  removeMatrixNodes,
  withChemEntry,
  withGapPair,
  type MatrixAgentDocument,
  type MatrixNode,
} from '../../src/domain/brain';
import { createVisionActionSeedAgentDocument, createVisionActionWorldRegistry } from '../../src/host';

const WORLD_REGISTRY = createVisionActionWorldRegistry();

const NEURON_PARAMS = { a: 0.02, b: 0.2, c: -65, d: 8, threshold: 30 };

const neuron = (
  id: string,
  overrides: Partial<Omit<Extract<MatrixNode, { kind: 'neuron' }>, 'id' | 'kind'>> = {}
): MatrixNode => ({
  id,
  kind: 'neuron',
  params: { ...NEURON_PARAMS },
  initialState: { v: -65 },
  ...overrides,
});

const input = (id: string, source: string): MatrixNode => ({
  id,
  kind: 'input',
  source,
});

const output = (id: string, target: string, decayPerSecond = 4): MatrixNode => ({
  id,
  kind: 'output',
  target,
  decayPerSecond,
});

const zeros = (n: number): number[][] => Array.from({ length: n }, () => Array.from({ length: n }, () => 0));

const buildDocument = (nodes: MatrixNode[], chem: number[][], gap: number[][] = zeros(nodes.length)): MatrixAgentDocument => ({
  schema: 'neuralsoup.matrix-agent',
  formatVersion: 1,
  metadata: {
    id: 'agent-matrix-test',
    name: 'Matrix Test Agent',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  nodes,
  chem,
  gap,
  chemParams: { tauRiseMs: 1, tauDecayMs: 5, delayMs: 0, eExc: 0, eInh: -70 },
  groups: [
    {
      id: 'root-group',
      children: nodes
        .filter((node) => node.kind === 'neuron')
        .map((node) => ({ scope: 'neuron' as const, nodeId: node.id })),
    },
  ],
  rootGroupId: 'root-group',
});

test('seed document compiles and summarizes', () => {
  const document = createVisionActionSeedAgentDocument(3);
  assert.deepEqual(validateMatrixDocument(document, WORLD_REGISTRY), []);

  const program = compileMatrixDocument(document, WORLD_REGISTRY);
  const summary = summarizeMatrixDocument(document);
  assert.equal(summary.inputSignalCount, 9);
  assert.equal(summary.outputSignalCount, 3);
  assert.equal(summary.neuronCount, 2);
  assert.equal(summary.chemEdgeCount, 13);
  assert.equal(summary.connectionCount, 13);
  assert.equal(summary.gapEdgeCount, 0);
  assert.equal(program.size, 14);
});

test('validateMatrixDocument rejects structural violations', () => {
  const base = () =>
    buildDocument(
      [neuron('a'), neuron('b'), input('in-0', 'vision.R.0'), output('out-0', 'action.move-forward')],
      zeros(4)
    );

  // 化学矩阵维度不匹配
  const badShape = base();
  (badShape.chem as number[][]).push([0, 0, 0, 0, 0]);
  assert.ok(
    validateMatrixDocument(badShape, WORLD_REGISTRY).some((issue) => issue.code === 'invalid-matrix-shape')
  );

  // 非有限条目
  const nonFinite = base();
  nonFinite.chem[0][1] = Number.NaN;
  assert.ok(
    validateMatrixDocument(nonFinite, WORLD_REGISTRY).some((issue) => issue.code === 'invalid-matrix-entry')
  );

  // 自连接
  const selfLoop = base();
  selfLoop.chem[0][0] = 1;
  assert.ok(
    validateMatrixDocument(selfLoop, WORLD_REGISTRY).some((issue) => issue.code === 'invalid-matrix-entry')
  );

  // 输出节点作为化学源
  const outputAsSource = base();
  outputAsSource.chem[3][0] = 1;
  assert.ok(
    validateMatrixDocument(outputAsSource, WORLD_REGISTRY).some((issue) => issue.code === 'invalid-matrix-entry')
  );

  // 输入节点作为目标
  const inputAsTarget = base();
  inputAsTarget.chem[0][2] = 1;
  assert.ok(
    validateMatrixDocument(inputAsTarget, WORLD_REGISTRY).some((issue) => issue.code === 'invalid-matrix-entry')
  );

  // 输入直连输出
  const inToOut = buildDocument(
    [input('in-0', 'vision.R.0'), output('out-0', 'action.move-forward')],
    [[0, 1], [0, 0]]
  );
  assert.ok(
    validateMatrixDocument(inToOut, WORLD_REGISTRY).some((issue) => issue.code === 'invalid-matrix-entry')
  );

  // gap 不对称
  const asymmetric = base();
  asymmetric.gap[0][1] = 0.5;
  assert.ok(
    validateMatrixDocument(asymmetric, WORLD_REGISTRY).some((issue) => issue.code === 'invalid-gap-entry')
  );

  // gap 涉及信号节点
  const gapOnSignal = base();
  gapOnSignal.gap[0][2] = 0.5;
  gapOnSignal.gap[2][0] = 0.5;
  assert.ok(
    validateMatrixDocument(gapOnSignal, WORLD_REGISTRY).some((issue) => issue.code === 'invalid-gap-entry')
  );

  // 输出 target 冲突
  const conflict = buildDocument(
    [neuron('a'), output('out-0', 'action.move-forward'), output('out-1', 'action.move-forward')],
    zeros(3)
  );
  assert.ok(
    validateMatrixDocument(conflict, WORLD_REGISTRY).some((issue) => issue.code === 'invalid-io-conflict')
  );

  // registry 不支持的 source/target
  const badBinding = base();
  (badBinding.nodes[2] as { source: string }).source = 'lidar.R.0';
  assert.ok(
    validateMatrixDocument(badBinding, WORLD_REGISTRY).some((issue) => issue.code === 'invalid-io-binding')
  );

  // 分组环
  const cyclic = base();
  cyclic.groups.push({ id: 'g2', children: [{ scope: 'group', nodeId: 'root-group' }] });
  cyclic.groups[0].children.push({ scope: 'group', nodeId: 'g2' });
  assert.ok(
    collectMatrixDocumentIssues(cyclic).some((issue) => issue.code === 'invalid-group-structure')
  );

  // 神经元无分组归属
  const orphan = base();
  orphan.groups = [{ id: 'root-group', children: [{ scope: 'neuron', nodeId: 'a' }] }];
  assert.ok(
    collectMatrixDocumentIssues(orphan).some((issue) => issue.code === 'invalid-group-structure')
  );

  // 根组缺失
  const noRoot = base();
  noRoot.rootGroupId = 'missing-root';
  assert.ok(collectMatrixDocumentIssues(noRoot).some((issue) => issue.code === 'missing-root-group'));
});

test('compileMatrixDocument throws MatrixValidationError carrying issues', () => {
  const document = buildDocument([neuron('a')], zeros(1));
  document.rootGroupId = 'nope';
  assert.throws(() => compileMatrixDocument(document, WORLD_REGISTRY), (error: unknown) => {
    assert.ok(error instanceof MatrixValidationError);
    assert.ok(error.issues.some((issue) => issue.code === 'missing-root-group'));
    return true;
  });
});

const compileTwoNeuronChain = (options: { weight?: number; delayMs?: number } = {}) => {
  const document = buildDocument(
    [input('in-0', 'vision.R.0'), neuron('pre'), neuron('post'), output('out-0', 'action.move-forward')],
    zeros(4)
  );
  document.chem[0][1] = 1; // 输入 → pre
  document.chem[1][2] = options.weight ?? 1; // pre → post
  document.chem[2][3] = 1; // post → 读出
  document.chemParams.delayMs = options.delayMs ?? 0;
  const program = compileMatrixDocument(document, WORLD_REGISTRY);
  return { document, program };
};

test('step drives neurons from sensory input through chemical conductance', () => {
  const { program } = compileTwoNeuronChain();
  let state = createMatrixProgramRuntimeState(program);

  let postSpiked = false;
  for (let tick = 0; tick < 500; tick += 1) {
    const result = stepMatrixProgram(program, { 'vision.R.0': 1 }, state, 1 / 1000, tick);
    state = result.runtimeState;
    if (state.spike[2]) {
      postSpiked = true;
      break;
    }
  }

  // 输入 → pre → post 的链路都应点燃
  assert.ok(postSpiked, 'post neuron should spike from chained chemical drive');
  assert.ok(state.lastSpikeTime[1] < state.lastSpikeTime[2]);
});

test('step delivers delayed events after delayMs', () => {
  const { program } = compileTwoNeuronChain({ delayMs: 50 });
  let state = createMatrixProgramRuntimeState(program);

  const resultFirst = stepMatrixProgram(program, { 'vision.R.0': 1 }, state, 1 / 1000, 0);
  state = resultFirst.runtimeState;
  // delayMs>0：事件未送达，pre 无化学驱动，v 只带静息漂移
  assert.ok(state.v[1] < -64.9, 'pre membrane should stay near resting before delivery');
  assert.ok(state.delayQueue.length > 0);

  // 推进 50ms 后事件应送达
  let elapsedMs = 0;
  const baselineV = state.v[1];
  while (elapsedMs < 100) {
    const result = stepMatrixProgram(program, { 'vision.R.0': 0 }, state, 1 / 1000, elapsedMs);
    state = result.runtimeState;
    elapsedMs += 1;
    if (state.v[1] > baselineV) {
      break;
    }
  }
  assert.ok(state.v[1] > baselineV, 'delayed event should lift pre membrane potential');
});

test('step applies gap junction drive symmetrically', () => {
  const document = buildDocument([neuron('a'), neuron('b')], zeros(2));
  document.nodes = document.nodes.map((node, index) =>
    node.kind === 'neuron' && index === 0 ? { ...node, initialState: { v: -40 } } : node
  );
  document.gap = [
    [0, 0.5],
    [0.5, 0],
  ];
  const program = compileMatrixDocument(document, WORLD_REGISTRY);
  const state = createMatrixProgramRuntimeState(program);

  const result = stepMatrixProgram(program, {}, state, 1 / 1000, 0);
  // a(−40) 高于 b(−65)：a 被拉低、b 被抬升
  assert.ok(result.runtimeState.v[0] < -40);
  assert.ok(result.runtimeState.v[1] > -65);
});

test('step inhibits through negative chemical weights', () => {
  const document = buildDocument(
    [input('in-0', 'vision.R.0'), neuron('target')],
    [[0, -1], [0, 0]]
  );
  document.chemParams.eInh = -70;
  const program = compileMatrixDocument(document, WORLD_REGISTRY);
  let state = createMatrixProgramRuntimeState(program);

  // 双指数电导首拍 g=0（rise==decay），第二拍起出现净电导
  let result = stepMatrixProgram(program, { 'vision.R.0': 1 }, state, 1 / 1000, 0);
  state = result.runtimeState;
  result = stepMatrixProgram(program, { 'vision.R.0': 1 }, state, 1 / 1000, 1);
  // 抑制性逆转电位 −70 < 静息 −65 → 膜电位被拉低
  assert.ok(result.runtimeState.v[1] < -65);
});

test('output latch fires on incoming spikes and decays', () => {
  const { program } = compileTwoNeuronChain();
  let state = createMatrixProgramRuntimeState(program);

  let fired: number | null = null;
  for (let tick = 0; tick < 500; tick += 1) {
    const result = stepMatrixProgram(program, { 'vision.R.0': 1 }, state, 1 / 1000, tick);
    state = result.runtimeState;
    if ((result.outputsByTarget['action.move-forward'] ?? 0) > 0.5) {
      fired = tick;
      break;
    }
  }
  assert.ok(fired != null, 'readout should latch within 500ms of drive');

  const decayed = stepMatrixProgram(program, { 'vision.R.0': 0 }, state, 0.1, 1000);
  assert.ok(decayed.outputsByTarget['action.move-forward'] < 1);
});

test('step never mutates program document or previous state', () => {
  const { document, program } = compileTwoNeuronChain();
  const documentSnapshot = JSON.stringify(document);
  const state = createMatrixProgramRuntimeState(program);
  const vSnapshot = Float64Array.from(state.v);
  const riseSnapshot = Float64Array.from(state.chemRise);

  stepMatrixProgram(program, { 'vision.R.0': 1 }, state, 1 / 1000, 0);

  assert.equal(JSON.stringify(program.document), documentSnapshot);
  assert.deepEqual(Array.from(state.v), Array.from(vSnapshot));
  assert.deepEqual(Array.from(state.chemRise), Array.from(riseSnapshot));
});

test('matrix edit helpers resize matrices and prune references', () => {
  const document = createVisionActionSeedAgentDocument(2);
  const withExtra = appendMatrixNode(document, neuron('neuron-3'));
  withExtra.groups[0].children.push({ scope: 'neuron', nodeId: 'neuron-3' });
  assert.equal(withExtra.nodes.length, document.nodes.length + 1);
  assert.equal(withExtra.chem.length, document.nodes.length + 1);
  assert.equal(withExtra.gap[withExtra.gap.length - 1].length, document.nodes.length + 1);

  const written = withChemEntry(withExtra, 0, withExtra.nodes.length - 1, 0.5);
  assert.equal(written.chem[0][withExtra.nodes.length - 1], 0.5);

  const gapped = withGapPair(written, 0, 1, 0.3);
  assert.equal(gapped.gap[0][1], 0.3);
  assert.equal(gapped.gap[1][0], 0.3);

  const removed = removeMatrixNodes(gapped, ['vision-R-0', 'vision-G-0', 'vision-B-0']);
  assert.equal(removed.removedNodeIds.length, 3);
  assert.equal(removed.document.nodes.length, withExtra.nodes.length - 3);
  assert.equal(removed.document.chem.length, withExtra.nodes.length - 3);
  assert.deepEqual(validateMatrixDocument(removed.document, WORLD_REGISTRY), []);
});
