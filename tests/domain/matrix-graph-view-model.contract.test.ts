import test from 'node:test';
import assert from 'node:assert/strict';
import type { MatrixAgentDocument, MatrixGroup, MatrixNeuronSpec, MatrixNode } from '../../src/domain/brain';
import { collectMatrixDocumentIssues, isNeuronNode } from '../../src/domain/brain';
import { buildAgentGraphViewModel } from '../../src/components/editor/graph/agentGraphViewModel';
import { createVisionActionSeedAgentDocument, createVisionActionWorldRegistry } from '../../src/host';

const WORLD_REGISTRY = createVisionActionWorldRegistry();

const NEURON_PARAMS = { a: 0.02, b: 0.2, c: -65, d: 8, threshold: 30 };

const neuronNode = (
  id: string,
  overrides: Partial<Omit<MatrixNeuronSpec, 'id' | 'kind'>> = {}
): MatrixNode => ({
  id,
  kind: 'neuron',
  params: { ...NEURON_PARAMS },
  initialState: { v: -65 },
  ...overrides,
});

const inputNode = (id: string, source = 'vision.R.0'): MatrixNode => ({ id, kind: 'input', source });

const outputNode = (id: string, target = 'action.move-forward'): MatrixNode => ({
  id,
  kind: 'output',
  target,
  decayPerSecond: 4,
});

const zeros = (n: number): number[][] => Array.from({ length: n }, () => Array.from({ length: n }, () => 0));

interface ViewModelDocumentOptions {
  nodes?: MatrixNode[];
  chem?: number[][];
  gap?: number[][];
  groups?: MatrixGroup[];
  layout?: Record<string, { position?: { x: number; y: number }; collapsed?: boolean }>;
}

const createViewModelDocument = (options: ViewModelDocumentOptions = {}): MatrixAgentDocument => {
  const nodes = options.nodes ?? [neuronNode('neuron-1'), neuronNode('neuron-2')];
  return {
    schema: 'neuralsoup.matrix-agent',
    formatVersion: 1,
    metadata: {
      id: 'agent-test',
      name: 'Agent Test',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    nodes,
    chem: options.chem ?? zeros(nodes.length),
    gap: options.gap ?? zeros(nodes.length),
    chemParams: { tauRiseMs: 1, tauDecayMs: 5, delayMs: 0, eExc: 0, eInh: -70 },
    groups:
      options.groups ??
      [
        {
          id: 'root-group',
          label: 'Root',
          children: [{ scope: 'group', nodeId: 'expanded-group' }],
        },
        {
          id: 'expanded-group',
          label: 'Expanded',
          children: nodes
            .filter(isNeuronNode)
            .map((node) => ({ scope: 'neuron' as const, nodeId: node.id })),
        },
      ],
    rootGroupId: 'root-group',
    layout: {
      nodes: {
        'expanded-group': {
          position: { x: 100, y: 120 },
          collapsed: false,
        },
        'neuron-1': { position: { x: 0, y: 0 } },
        'neuron-2': { position: { x: 80, y: 0 } },
        ...options.layout,
      },
    },
  };
};

const buildViewModel = (document: MatrixAgentDocument, navigationPath: string[], draftNodePositions: Record<string, { x: number; y: number }> = {}) =>
  buildAgentGraphViewModel({
    document,
    navigationPath,
    draftNodePositions,
    runtimeActiveNodeIds: [],
    worldRegistry: WORLD_REGISTRY,
  });

test('agent graph view expanded children expose separate viewId and refId indexes', () => {
  const document = createViewModelDocument();
  const viewModel = buildViewModel(document, [document.rootGroupId]);

  const expandedChild = viewModel.nodes.find((node) => node.viewId === 'expanded-group::neuron-1');
  assert.ok(expandedChild);
  assert.equal(viewModel.viewNodeByViewId.get('expanded-group::neuron-1'), expandedChild);
  assert.equal(viewModel.viewNodeByViewId.get('neuron-1'), undefined);
});

test('agent graph view expanded children use viewId for active highlights', () => {
  const document = createViewModelDocument();
  const viewModel = buildAgentGraphViewModel({
    document,
    navigationPath: [document.rootGroupId],
    draftNodePositions: {},
    runtimeActiveNodeIds: ['neuron-1'],
    worldRegistry: WORLD_REGISTRY,
  });

  assert.equal(viewModel.activeViewNodeIds.has('expanded-group::neuron-1'), true);
  assert.equal(viewModel.activeViewNodeIds.has('neuron-1'), false);
});

test('agent graph identity semantics keep expanded child as view projection while enter scope switches to ref identity', () => {
  const document = createViewModelDocument();

  const expandedScopeView = buildAgentGraphViewModel({
    document,
    navigationPath: [document.rootGroupId],
    draftNodePositions: {},
    runtimeActiveNodeIds: ['neuron-1'],
    worldRegistry: WORLD_REGISTRY,
  });
  const enteredScopeView = buildAgentGraphViewModel({
    document,
    navigationPath: [document.rootGroupId, 'expanded-group'],
    draftNodePositions: {},
    runtimeActiveNodeIds: ['neuron-1'],
    worldRegistry: WORLD_REGISTRY,
  });

  assert.equal(expandedScopeView.scopeKey, 'root');
  assert.equal(enteredScopeView.scopeKey, 'root-group/expanded-group');
  assert.deepEqual(expandedScopeView.breadcrumbs.map((item) => item.id), ['root']);
  assert.deepEqual(enteredScopeView.breadcrumbs.map((item) => item.id), ['root', 'root-group', 'expanded-group']);
  assert.equal(expandedScopeView.activeViewNodeIds.has('expanded-group::neuron-1'), true);
  assert.equal(enteredScopeView.activeViewNodeIds.has('neuron-1'), true);
  assert.equal(enteredScopeView.activeViewNodeIds.has('expanded-group::neuron-1'), false);
});

test('agent graph expanded group size derives from persisted child bounds with padding and minimum size', () => {
  const document = createViewModelDocument({
    layout: {
      'neuron-1': { position: { x: 0, y: 0 } },
      'neuron-2': { position: { x: 420, y: 260 } },
    },
  });

  const viewModel = buildAgentGraphViewModel({
    document,
    navigationPath: [document.rootGroupId],
    draftNodePositions: {
      'neuron-1': { x: 1400, y: 1300 },
      'neuron-2': { x: 1800, y: 1600 },
    },
    runtimeActiveNodeIds: [],
    worldRegistry: WORLD_REGISTRY,
  });

  const expandedGroup = viewModel.nodes.find((node) => node.id === 'expanded-group');
  assert.ok(expandedGroup);
  assert.equal(expandedGroup.width, 494);
  assert.equal(expandedGroup.height, 334);
});

test('agent graph expanded child local projection uses persisted canvas position and ignores transient draft positions', () => {
  const document = createViewModelDocument({
    layout: {
      'neuron-1': { position: { x: 0, y: 0 } },
      'neuron-2': { position: { x: 420, y: 260 } },
    },
  });

  const viewModel = buildAgentGraphViewModel({
    document,
    navigationPath: [document.rootGroupId],
    draftNodePositions: {
      'neuron-1': { x: 1000, y: 1000 },
      'neuron-2': { x: 2000, y: 2000 },
    },
    runtimeActiveNodeIds: [],
    worldRegistry: WORLD_REGISTRY,
  });

  const child1 = viewModel.nodes.find((node) => node.viewId === 'expanded-group::neuron-1');
  const child2 = viewModel.nodes.find((node) => node.viewId === 'expanded-group::neuron-2');
  assert.ok(child1);
  assert.ok(child2);
  assert.equal(child1.x, 130);
  assert.equal(child1.y, 150);
  assert.equal(child2.x, 550);
  assert.equal(child2.y, 410);
});

test('agent graph root flattened scope exposes signal leaves and expanded brain groups', () => {
  const document = createViewModelDocument({
    nodes: [neuronNode('neuron-1'), neuronNode('neuron-2'), inputNode('vision-R-0'), outputNode('output-move-forward')],
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [{ scope: 'group', nodeId: 'expanded-group' }],
      },
      {
        id: 'expanded-group',
        label: 'Expanded',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
        ],
      },
    ],
    layout: {
      'vision-R-0': { position: { x: 0, y: 0 } },
      'output-move-forward': { position: { x: 320, y: 0 } },
    },
  });

  const rootView = buildViewModel(document, []);

  // 扁平 root 层：root 组的直属子组直接可见。
  const brainExpandedChild = rootView.nodes.find((node) => node.id === 'expanded-group');
  assert.ok(brainExpandedChild);
  assert.equal(brainExpandedChild.previewOnly, false);
  assert.equal(brainExpandedChild.movable, true);
  assert.equal(brainExpandedChild.navigable, true);
  assert.equal(brainExpandedChild.editable, false);
  assert.equal(brainExpandedChild.rootContainer, false);

  const visionSignal = rootView.nodes.find((node) => node.id === 'vision-R-0');
  assert.ok(visionSignal);
  assert.equal(visionSignal.previewOnly, false);
  assert.equal(visionSignal.connectableSource, true);
  assert.equal(visionSignal.connectableTarget, false);
});

test('agent graph root brain child scope does not inject orphan adapter proxy nodes', () => {
  const document = createViewModelDocument();
  const viewModel = buildViewModel(document, [document.rootGroupId]);

  assert.equal(viewModel.nodes.some((node) => node.proxy), false);
});

test('agent graph derives chem links by scanning matrix nonzeros in both directions', () => {
  const document = createViewModelDocument({
    nodes: [inputNode('vision-G-0'), neuronNode('neuron-1'), neuronNode('neuron-2'), outputNode('output-move-forward')],
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'signal', nodeId: 'vision-G-0' },
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
          { scope: 'signal', nodeId: 'output-move-forward' },
        ],
      },
    ],
    chem: [
      [0, 1, 0, 0],
      [0, 0, 0.5, 1],
      [0, 0, 0, 0.75],
      [0, 0, 0, 0],
    ],
    layout: {
      'vision-G-0': { position: { x: 0, y: 0 } },
      'output-move-forward': { position: { x: 320, y: 0 } },
    },
  });

  const viewModel = buildViewModel(document, [document.rootGroupId]);

  const signalToNeuron = viewModel.links.find(
    (link) => link.fromRefNodeId === 'vision-G-0' && link.toRefNodeId === 'neuron-1'
  );
  assert.ok(signalToNeuron);
  assert.equal(signalToNeuron.kind, 'chem');
  assert.equal(signalToNeuron.weight, 1);
  assert.equal(signalToNeuron.aggregate, false);

  const neuronToNeuron = viewModel.links.find(
    (link) => link.fromRefNodeId === 'neuron-1' && link.toRefNodeId === 'neuron-2'
  );
  assert.ok(neuronToNeuron);
  assert.equal(neuronToNeuron.weight, 0.5);

  const neuronToOutput = viewModel.links.find(
    (link) => link.fromRefNodeId === 'neuron-2' && link.toRefNodeId === 'output-move-forward'
  );
  assert.ok(neuronToOutput);
  assert.equal(neuronToOutput.kind, 'chem');
});

test('agent graph derives gap links from the symmetric upper triangle', () => {
  const document = createViewModelDocument({
    gap: [
      [0, 0.3],
      [0.3, 0],
    ],
  });

  const viewModel = buildViewModel(document, ['expanded-group']);
  const gapLink = viewModel.links.find((link) => link.kind === 'gap');
  assert.ok(gapLink);
  assert.equal(gapLink.count, 1);
  assert.equal(gapLink.weight, 0.3);
  assert.equal(gapLink.aggregate, false);
  const gapLeafId = gapLink.leafLinkIds[0]!;
  assert.match(gapLeafId, /^gap:neuron-1\|neuron-2$/);
  assert.equal(viewModel.indexes.leafLinkById.get(gapLeafId)?.kind, 'gap');
});

test('agent graph root scope keeps aggregate links visible after grouping neurons under a child group', () => {
  const document = createViewModelDocument({
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'group', nodeId: 'group-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
        ],
      },
      {
        id: 'group-1',
        label: 'Grouped',
        children: [{ scope: 'neuron', nodeId: 'neuron-1' }],
      },
    ],
    chem: [
      [0, 1],
      [0, 0],
    ],
    layout: {
      'group-1': { position: { x: 100, y: 120 } },
    },
  });

  const viewModel = buildViewModel(document, [document.rootGroupId]);

  const aggregateLink = viewModel.links.find((link) => link.fromNodeId === 'group-1' && link.toNodeId === 'neuron-2');
  assert.ok(aggregateLink);
  assert.equal(aggregateLink.aggregate, true);
  assert.equal(aggregateLink.count, 1);
  assert.equal(aggregateLink.weight, 1);

  const groupScopeView = buildViewModel(document, [document.rootGroupId, 'group-1']);

  assert.equal(groupScopeView.links.some((link) => link.fromNodeId === 'group-1' && link.toNodeId === 'group-1'), false);
});

test('agent graph aggregate links sum leaf weights across the same scope pair', () => {
  const document = createViewModelDocument({
    nodes: [inputNode('vision-R-0'), inputNode('vision-G-0'), neuronNode('neuron-1'), neuronNode('neuron-2')],
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'group', nodeId: 'expanded-group' },
          { scope: 'signal', nodeId: 'vision-R-0' },
          { scope: 'signal', nodeId: 'vision-G-0' },
        ],
      },
      {
        id: 'expanded-group',
        label: 'Expanded',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
        ],
      },
    ],
    chem: [
      [0, 0, 4, 0],
      [0, 0, 3, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ],
    layout: {
      'expanded-group': { collapsed: true },
    },
  });

  const viewModel = buildViewModel(document, [document.rootGroupId]);

  const aggregateInputLink = viewModel.links.find(
    (link) => link.aggregate && link.fromNodeId === 'vision-R-0' && link.toNodeId === 'expanded-group'
  );
  assert.ok(aggregateInputLink);
  assert.equal(aggregateInputLink.count, 1);
  assert.equal(aggregateInputLink.weight, 4);

  const fanInLink = viewModel.links.find(
    (link) => link.aggregate && link.fromNodeId === 'vision-G-0' && link.toNodeId === 'expanded-group'
  );
  assert.ok(fanInLink);
  assert.equal(fanInLink.weight, 3);
});

test('agent graph projects grouped signal links onto the visible group node and hides grouped leaves from top level', () => {
  const document = createViewModelDocument({
    nodes: [neuronNode('neuron-1'), neuronNode('neuron-2'), inputNode('sensor-R-0')],
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'group', nodeId: 'group-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
        ],
      },
      {
        id: 'group-1',
        label: 'Grouped',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'signal', nodeId: 'sensor-R-0' },
        ],
      },
    ],
    chem: [
      [0, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
    ],
  });

  const rootView = buildViewModel(document, []);
  assert.equal(rootView.currentChildren.some((node) => node.refNodeId === 'sensor-R-0'), false);

  const rootGroupScopeView = buildViewModel(document, [document.rootGroupId]);
  assert.equal(
    rootGroupScopeView.links.some((link) => link.fromNodeId === 'group-1' && link.toNodeId === 'neuron-2'),
    true
  );

  const groupScopeView = buildViewModel(document, [document.rootGroupId, 'group-1']);
  assert.equal(groupScopeView.currentChildren.some((node) => node.refNodeId === 'sensor-R-0'), true);
  assert.equal(groupScopeView.links.some((link) => link.fromNodeId === 'group-1' && link.toNodeId === 'group-1'), false);
  assert.equal(groupScopeView.links.length, 0);
});

test('agent graph signals report installed state from registry-resolvable io bindings', () => {
  const document = createViewModelDocument({
    nodes: [
      neuronNode('neuron-1'),
      neuronNode('neuron-2'),
      inputNode('vision-R-0', 'vision.R.0'),
      inputNode('vision-R-1', 'vision.R.1'),
      inputNode('bad-input', 'lidar.R.0'),
      outputNode('output-move-forward', 'action.move-forward'),
      outputNode('bad-output', 'action.unknown'),
    ],
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'group', nodeId: 'expanded-group' },
          { scope: 'signal', nodeId: 'vision-R-0' },
          { scope: 'signal', nodeId: 'vision-R-1' },
          { scope: 'signal', nodeId: 'bad-input' },
          { scope: 'signal', nodeId: 'output-move-forward' },
          { scope: 'signal', nodeId: 'bad-output' },
        ],
      },
      {
        id: 'expanded-group',
        label: 'Expanded',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
        ],
      },
    ],
  });

  const rootView = buildViewModel(document, [document.rootGroupId]);

  const installedInput = rootView.nodes.find((node) => node.id === 'vision-R-0');
  const canonicalOnlyInput = rootView.nodes.find((node) => node.id === 'vision-R-1');
  const unsupportedInput = rootView.nodes.find((node) => node.id === 'bad-input');
  const installedOutput = rootView.nodes.find((node) => node.id === 'output-move-forward');
  const unsupportedOutput = rootView.nodes.find((node) => node.id === 'bad-output');
  assert.ok(installedInput);
  assert.ok(canonicalOnlyInput);
  assert.ok(unsupportedInput);
  assert.ok(installedOutput);
  assert.ok(unsupportedOutput);
  assert.equal(installedInput.runtimeInstalledLeafCount, 1);
  assert.equal(installedInput.detail, 'input / installed');
  assert.equal(canonicalOnlyInput.detail, 'input / installed');
  assert.equal(unsupportedInput.detail, 'input / canonical-only');
  assert.equal(installedOutput.runtimeInstalledLeafCount, 1);
  assert.equal(installedOutput.detail, 'output / installed');
  assert.equal(unsupportedOutput.detail, 'output / canonical-only');
});

test('agent graph signal links aggregate onto child groups and stay inspectable', () => {
  const document = createViewModelDocument({
    nodes: [neuronNode('neuron-1'), neuronNode('neuron-2'), inputNode('vision-G-0'), outputNode('output-move-forward')],
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'group', nodeId: 'expanded-group' },
          { scope: 'signal', nodeId: 'vision-G-0' },
          { scope: 'signal', nodeId: 'output-move-forward' },
        ],
      },
      {
        id: 'expanded-group',
        label: 'Expanded',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
        ],
      },
    ],
    chem: [
      [0, 0, 0, 0],
      [0, 0, 0, 1],
      [1, 0, 0, 0],
      [0, 0, 0, 0],
    ],
    layout: {
      'expanded-group': { collapsed: true },
    },
  });

  const viewModel = buildViewModel(document, [document.rootGroupId]);

  const inputAggregateLink = viewModel.links.find(
    (link) => link.aggregate && link.fromRefNodeId === 'vision-G-0' && link.toRefNodeId === 'expanded-group'
  );
  const outputAggregateLink = viewModel.links.find(
    (link) => link.aggregate && link.fromRefNodeId === 'expanded-group' && link.toRefNodeId === 'output-move-forward'
  );
  assert.ok(inputAggregateLink);
  assert.ok(outputAggregateLink);
  assert.equal(inputAggregateLink.aggregate, true);
  assert.equal(outputAggregateLink.aggregate, true);
  assert.deepEqual(inputAggregateLink.leafLinkIds, ['chem:vision-G-0->neuron-1']);
  assert.deepEqual(outputAggregateLink.leafLinkIds, ['chem:neuron-2->output-move-forward']);
  assert.equal(inputAggregateLink.inspectable, true);
  assert.equal(inputAggregateLink.editable, true);
});

test('agent graph neuron record keeps inline params', () => {
  const document = createViewModelDocument({
    nodes: [
      neuronNode('neuron-1', {
        params: { ...NEURON_PARAMS, threshold: 30 },
      }),
      neuronNode('neuron-2'),
    ],
  });

  const viewModel = buildViewModel(document, [document.rootGroupId]);
  const neuronRecord = viewModel.indexes.nodeById.get('neuron-1');
  assert.ok(neuronRecord?.neuron);
  assert.equal(neuronRecord.neuron.params.threshold, 30);
  assert.equal(neuronRecord.neuron.initialState.v, -65);
});

test('agent graph root scope uses the canonical rootGroupId as the top-level brain node id', () => {
  const document = createViewModelDocument({
    groups: [
      {
        id: 'expanded-group',
        label: 'Expanded',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
        ],
      },
      {
        id: 'root-group',
        label: 'Root',
        children: [{ scope: 'group', nodeId: 'expanded-group' }],
      },
    ],
  });

  const rootView = buildViewModel(document, []);

  // 即使 root 组不是 groups 数组第一项，扁平 root 层展示的顶层分组也是 canonical root 组的直属子组。
  const rootBrainNode = rootView.nodes.find((node) => node.refNodeId === 'expanded-group');
  assert.ok(rootBrainNode);
  assert.equal(rootBrainNode.id, 'expanded-group');
  assert.equal(rootBrainNode.rootContainer, false);
  assert.equal(rootView.nodes.some((node) => node.id === document.rootGroupId), false);
});

test('agent graph projects the canonical root even when the root group is not the first group entry', () => {
  const document = createViewModelDocument({
    groups: [
      {
        id: 'expanded-group',
        label: 'Expanded',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
        ],
      },
      {
        id: 'root-group',
        label: 'Root',
        children: [{ scope: 'group', nodeId: 'expanded-group' }],
      },
    ],
  });

  const rootView = buildViewModel(document, []);

  assert.deepEqual(
    rootView.nodes
      .filter((node) => node.kind === 'neuron-group')
      .map((node) => node.refNodeId),
    ['expanded-group']
  );

  const rootScopeView = buildViewModel(document, [document.rootGroupId]);

  // ['root-group'] 折叠成扁平 root scope：不重复渲染 root 组直属子组。
  assert.deepEqual(
    rootScopeView.nodes
      .filter((node) => node.parentId === document.rootGroupId)
      .map((node) => node.refNodeId),
    []
  );
});

test('agent graph detects group cycles without recursive blow-up', () => {
  const document = createViewModelDocument({
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [{ scope: 'group', nodeId: 'expanded-group' }],
      },
      {
        id: 'expanded-group',
        label: 'Expanded',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
          { scope: 'group', nodeId: 'root-group' },
        ],
      },
    ],
  });

  assert.equal(
    collectMatrixDocumentIssues(document).some((issue) => issue.code === 'invalid-group-structure'),
    true
  );

  const rootView = buildViewModel(document, []);
  assert.deepEqual(
    rootView.nodes
      .filter((node) => node.kind === 'neuron-group')
      .map((node) => node.refNodeId),
    ['expanded-group', 'root-group']
  );

  const rootScopeView = buildViewModel(document, [document.rootGroupId]);

  assert.equal(rootScopeView.nodes.length < 10, true);
  assert.equal(new Set(rootScopeView.nodes.map((node) => node.viewId)).size, rootScopeView.nodes.length);
  assert.equal(rootScopeView.nodes.some((node) => node.refNodeId === 'expanded-group'), true);
});

test('agent graph unowned signal nodes still surface at root scope', () => {
  const document = createViewModelDocument({
    nodes: [neuronNode('neuron-1'), neuronNode('neuron-2'), inputNode('vision-R-9'), outputNode('output-turn-left')],
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [{ scope: 'group', nodeId: 'expanded-group' }],
      },
      {
        id: 'expanded-group',
        label: 'Expanded',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
        ],
      },
    ],
  });

  const rootView = buildViewModel(document, []);
  assert.equal(rootView.nodes.some((node) => node.id === 'vision-R-9'), true);
  assert.equal(rootView.nodes.some((node) => node.id === 'output-turn-left'), true);
  const unownedInput = rootView.nodes.find((node) => node.id === 'vision-R-9');
  assert.ok(unownedInput);
  assert.equal(unownedInput.direction, 'input');

  const unownedOutput = rootView.nodes.find((node) => node.id === 'output-turn-left');
  assert.ok(unownedOutput);
  assert.equal(unownedOutput.direction, 'output');
});

test('seed document flat root scope shows neurons and unowned signals directly with no root-group node', () => {
  const document = createVisionActionSeedAgentDocument(3, '当前 Agent');
  const rootView = buildViewModel(document, []);

  // 扁平 root 层：root 组不渲染为节点；root 组直属神经元与游离信号并列。
  assert.equal(rootView.nodes.some((node) => node.id === document.rootGroupId), false);
  const kinds: Record<string, number> = {};
  for (const node of rootView.nodes) {
    kinds[node.kind] = (kinds[node.kind] ?? 0) + 1;
  }
  assert.equal(kinds['neuron'], 2);
  assert.equal(kinds['signal'], 12);
  assert.equal(rootView.nodes.length, 14);
  assert.equal(rootView.nodes.some((node) => node.id === 'neuron-1'), true);
  assert.equal(rootView.nodes.some((node) => node.id === 'vision-R-0'), true);
  assert.equal(rootView.nodes.some((node) => node.id === 'output-move-forward'), true);

  // 神经元始终按已安装渲染（编译期总有定义）。
  const neuronRecord = rootView.nodes.find((node) => node.id === 'neuron-1');
  assert.ok(neuronRecord);
  assert.equal(neuronRecord.runtimeInstalled, true);
  assert.equal(neuronRecord.runtimeInstalledLeafCount, 1);

  // 信号→神经元的化学链路直接落在叶子节点上。
  assert.equal(
    rootView.links.some(
      (link) => link.fromNodeId === 'vision-R-0' && link.toNodeId === 'neuron-1' && link.kind === 'chem' && !link.aggregate
    ),
    true
  );
  assert.equal(
    rootView.links.some(
      (link) => link.fromNodeId === 'neuron-1' && link.toNodeId === 'neuron-2' && link.kind === 'chem' && !link.aggregate
    ),
    true
  );

  // ['root-group'] 折叠成同一扁平层：进入 root 组是视图上的 no-op。
  const reenteredView = buildViewModel(document, [document.rootGroupId]);
  assert.equal(reenteredView.scopeKey, 'root');
  assert.deepEqual(reenteredView.breadcrumbs.map((item) => item.id), ['root']);
  assert.deepEqual(
    reenteredView.nodes.map((node) => node.viewId),
    rootView.nodes.map((node) => node.viewId)
  );
});
