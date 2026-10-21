import test from 'node:test';
import assert from 'node:assert/strict';
import type { MatrixAgentDocument, MatrixNeuronSpec, MatrixNode } from '../../src/domain/brain';
import { collectMatrixDocumentIssues, validateMatrixDocument } from '../../src/domain/brain';
import { createVisionActionWorldRegistry } from '../../src/host';
import {
  aggregateDocumentNodesIntoGroup,
  reparentDocumentNode,
  tryAggregateDocumentNodesIntoGroup,
  tryCreateNeuronAndConnectInGroup,
  tryReparentDocumentNode,
  tryUngroupDocumentGroup,
  ungroupDocumentGroup,
} from '../../src/components/editor/graph/agentGraphEditing';

const WORLD_REGISTRY = createVisionActionWorldRegistry();

const NEURON_PARAMS = { a: 0.02, b: 0.2, c: -65, d: 8, threshold: 30 };

const neuron = (id: string): MatrixNeuronSpec => ({
  id,
  kind: 'neuron',
  label: id,
  params: { ...NEURON_PARAMS },
  initialState: { v: -65 },
});

const input = (id: string, source = 'vision.R.0'): MatrixNode => ({ id, kind: 'input', source });

const zeros = (n: number): number[][] => Array.from({ length: n }, () => Array.from({ length: n }, () => 0));

interface EditingDocumentOptions {
  nodes?: MatrixNode[];
  chem?: number[][];
  groups?: MatrixAgentDocument['groups'];
  layout?: Record<string, { position?: { x: number; y: number }; collapsed?: boolean }>;
}

const createEditingDocument = (options: EditingDocumentOptions = {}): MatrixAgentDocument => {
  const nodes = options.nodes ?? [neuron('neuron-1'), neuron('neuron-2'), neuron('neuron-3')];
  return {
    schema: 'neuralsoup.matrix-agent',
    formatVersion: 1,
    metadata: {
      id: 'agent-editing-test',
      name: 'Agent Editing Test',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    nodes,
    chem: options.chem ?? zeros(nodes.length),
    gap: zeros(nodes.length),
    chemParams: { tauRiseMs: 1, tauDecayMs: 5, delayMs: 0, eExc: 0, eInh: -70 },
    groups:
      options.groups ??
      [
        {
          id: 'root-group',
          label: 'Root',
          children: nodes
            .filter((node) => node.kind === 'neuron')
            .map((node) => ({ scope: 'neuron' as const, nodeId: node.id })),
        },
      ],
    rootGroupId: 'root-group',
    layout: {
      nodes: {
        'neuron-1': { position: { x: 120, y: 80 } },
        'neuron-2': { position: { x: 200, y: 140 } },
        'neuron-3': { position: { x: 320, y: 260 } },
        ...options.layout,
      },
    },
  };
};

const createAggregateInput = () => ({
  parentGroupId: 'root-group',
  selectedNodeIds: ['neuron-1', 'neuron-2'],
  nextGroupId: 'group-1',
  nextGroupLabel: '神经元组1',
  nextGroupPosition: { x: 120, y: 80 },
  childPositionsById: {
    'neuron-1': { x: 0, y: 0 },
    'neuron-2': { x: 80, y: 60 },
  },
});

test('tryAggregateDocumentNodesIntoGroup returns an updated document on the happy path', () => {
  const result = tryAggregateDocumentNodesIntoGroup(createEditingDocument(), createAggregateInput());

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }

  const root = result.document.groups.find((group) => group.id === 'root-group');
  const group = result.document.groups.find((group) => group.id === 'group-1');

  assert.ok(root);
  assert.ok(group);
  assert.deepEqual(root.children, [
    { scope: 'group', nodeId: 'group-1' },
    { scope: 'neuron', nodeId: 'neuron-3' },
  ]);
  assert.deepEqual(group.children, [
    { scope: 'neuron', nodeId: 'neuron-1' },
    { scope: 'neuron', nodeId: 'neuron-2' },
  ]);
  assert.deepEqual(result.document.layout?.nodes['group-1']?.position, { x: 120, y: 80 });
  assert.deepEqual(result.document.layout?.nodes['neuron-1']?.position, { x: 0, y: 0 });
  assert.deepEqual(result.document.layout?.nodes['neuron-2']?.position, { x: 80, y: 60 });
  assert.deepEqual(collectMatrixDocumentIssues(result.document), []);
});

test('tryAggregateDocumentNodesIntoGroup accepts root-level signal selections that are not yet owned by any group', () => {
  const document = createEditingDocument({
    nodes: [neuron('neuron-1'), neuron('neuron-2'), neuron('neuron-3'), input('input-signal-1')],
  });

  const result = tryAggregateDocumentNodesIntoGroup(document, {
    parentGroupId: 'root-group',
    selectedNodeIds: ['neuron-1', 'input-signal-1'],
    nextGroupId: 'group-signal',
    nextGroupLabel: '信号组',
    nextGroupPosition: { x: 120, y: 80 },
    childPositionsById: {
      'neuron-1': { x: 0, y: 0 },
      'input-signal-1': { x: 80, y: 60 },
    },
  });

  if (!result.ok) {
    assert.fail(result.issues.map((issue) => issue.message).join(' | '));
  }

  const root = result.document.groups.find((group) => group.id === 'root-group');
  const group = result.document.groups.find((group) => group.id === 'group-signal');
  assert.ok(root);
  assert.ok(group);
  assert.deepEqual(root.children, [
    { scope: 'group', nodeId: 'group-signal' },
    { scope: 'neuron', nodeId: 'neuron-2' },
    { scope: 'neuron', nodeId: 'neuron-3' },
  ]);
  assert.deepEqual(group.children, [
    { scope: 'neuron', nodeId: 'neuron-1' },
    { scope: 'signal', nodeId: 'input-signal-1' },
  ]);
  assert.deepEqual(result.document.layout?.nodes['input-signal-1']?.position, { x: 80, y: 60 });
});

test('ungroupDocumentGroup restores grouped children into parent scope and reprojects absolute positions', () => {
  const aggregated = aggregateDocumentNodesIntoGroup(createEditingDocument(), createAggregateInput());
  const next = ungroupDocumentGroup(aggregated, 'root-group', 'group-1');

  const root = next.groups.find((group) => group.id === 'root-group');
  const group = next.groups.find((group) => group.id === 'group-1');

  assert.ok(root);
  assert.equal(group, undefined);
  assert.deepEqual(root.children, [
    { scope: 'neuron', nodeId: 'neuron-1' },
    { scope: 'neuron', nodeId: 'neuron-2' },
    { scope: 'neuron', nodeId: 'neuron-3' },
  ]);
  assert.equal(next.layout?.nodes['group-1'], undefined);
  assert.deepEqual(next.layout?.nodes['neuron-1']?.position, { x: 120, y: 80 });
  assert.deepEqual(next.layout?.nodes['neuron-2']?.position, { x: 200, y: 140 });
  assert.deepEqual(collectMatrixDocumentIssues(next), []);
});

test('tryCreateNeuronAndConnectInGroup appends the neuron, parent child ref, chem entries, and layout', () => {
  const document = createEditingDocument({
    nodes: [neuron('neuron-1'), input('input-signal-1')],
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'signal', nodeId: 'input-signal-1' },
        ],
      },
    ],
  });

  const result = tryCreateNeuronAndConnectInGroup(document, {
    parentGroupId: 'root-group',
    neuron: { ...neuron('neuron-4'), label: 'Neuron 4' },
    position: { x: 400, y: 320 },
    links: [
      { kind: 'chem', direction: 'incoming', peerNodeId: 'neuron-1', weight: 0.8 },
      { kind: 'chem', direction: 'incoming', peerNodeId: 'input-signal-1', weight: 1 },
    ],
  });

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }

  const document2 = result.document;
  assert.equal(document2.nodes.some((node) => node.id === 'neuron-4'), true);
  assert.deepEqual(document2.groups[0]?.children.at(-1), { scope: 'neuron', nodeId: 'neuron-4' });
  const indexOf = new Map(document2.nodes.map((node, index) => [node.id, index]));
  assert.equal(document2.chem[indexOf.get('neuron-1')!][indexOf.get('neuron-4')!], 0.8);
  assert.equal(document2.chem[indexOf.get('input-signal-1')!][indexOf.get('neuron-4')!], 1);
  assert.deepEqual(document2.layout?.nodes['neuron-4']?.position, { x: 400, y: 320 });
  assert.deepEqual(validateMatrixDocument(document2, WORLD_REGISTRY), []);
});

test('tryCreateNeuronAndConnectInGroup can write symmetric gap pairs between neurons', () => {
  const result = tryCreateNeuronAndConnectInGroup(createEditingDocument(), {
    parentGroupId: 'root-group',
    neuron: neuron('neuron-4'),
    position: { x: 10, y: 10 },
    links: [{ kind: 'gap', direction: 'incoming', peerNodeId: 'neuron-1', weight: 0.4 }],
  });

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }

  const indexOf = new Map(result.document.nodes.map((node, index) => [node.id, index]));
  const left = indexOf.get('neuron-1')!;
  const right = indexOf.get('neuron-4')!;
  assert.equal(result.document.gap[left][right], 0.4);
  assert.equal(result.document.gap[right][left], 0.4);
});

test('tryAggregateDocumentNodesIntoGroup rejects insufficient selection and keeps safe wrapper as no-op', () => {
  const document = createEditingDocument();
  const result = tryAggregateDocumentNodesIntoGroup(document, {
    ...createAggregateInput(),
    selectedNodeIds: ['neuron-1'],
  });

  assert.deepEqual(result, {
    ok: false,
    reason: 'insufficient-selection',
    issues: [
      {
        code: 'insufficient-selection',
        message: 'Cannot aggregate fewer than two selected child nodes.',
      },
    ],
  });
  assert.equal(
    aggregateDocumentNodesIntoGroup(document, {
      ...createAggregateInput(),
      selectedNodeIds: ['neuron-1'],
    }),
    document
  );
});

test('tryAggregateDocumentNodesIntoGroup rejects when a selected neuron is owned by another group', () => {
  const document = createEditingDocument({
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
          { scope: 'neuron', nodeId: 'neuron-3' },
          { scope: 'group', nodeId: 'group-foreign' },
        ],
      },
      {
        id: 'group-foreign',
        label: 'Foreign',
        children: [{ scope: 'neuron', nodeId: 'neuron-9' }],
      },
    ],
    nodes: [neuron('neuron-1'), neuron('neuron-2'), neuron('neuron-3'), neuron('neuron-9')],
  });

  const result = tryAggregateDocumentNodesIntoGroup(document, {
    ...createAggregateInput(),
    selectedNodeIds: ['neuron-1', 'neuron-9'],
  });

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }

  assert.equal(result.reason, 'child-not-owned-by-parent');
  assert.match(result.issues[0]?.message ?? '', /neuron-9/);
});

test('tryAggregateDocumentNodesIntoGroup rejects id collisions before rewriting groups', () => {
  const document = createEditingDocument();
  const result = tryAggregateDocumentNodesIntoGroup(document, {
    ...createAggregateInput(),
    nextGroupId: 'neuron-3',
  });

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }

  assert.equal(result.reason, 'duplicate-node-id');
  assert.equal(aggregateDocumentNodesIntoGroup(document, { ...createAggregateInput(), nextGroupId: 'neuron-3' }), document);
});

test('tryCreateNeuronAndConnectInGroup rejects duplicate node ids and keeps safe wrapper as no-op', () => {
  const document = createEditingDocument();
  const result = tryCreateNeuronAndConnectInGroup(document, {
    parentGroupId: 'root-group',
    neuron: neuron('neuron-2'),
    position: { x: 0, y: 0 },
  });

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }

  assert.equal(result.reason, 'duplicate-node-id');
  assert.equal(
    tryCreateNeuronAndConnectInGroup(document, {
      parentGroupId: 'root-group',
      neuron: neuron('neuron-2'),
      position: { x: 0, y: 0 },
    }).ok,
    false
  );
});

test('tryCreateNeuronAndConnectInGroup rejects gap links onto signal endpoints', () => {
  const document = createEditingDocument({
    nodes: [neuron('neuron-1'), input('input-signal-1')],
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'signal', nodeId: 'input-signal-1' },
        ],
      },
    ],
  });

  const result = tryCreateNeuronAndConnectInGroup(document, {
    parentGroupId: 'root-group',
    neuron: neuron('neuron-4'),
    position: { x: 0, y: 0 },
    links: [{ kind: 'gap', direction: 'incoming', peerNodeId: 'input-signal-1', weight: 1 }],
  });

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }

  assert.equal(result.reason, 'invalid-link-endpoint');
});

test('tryUngroupDocumentGroup rejects missing parent ownership and keeps safe wrapper as no-op', () => {
  const aggregated = aggregateDocumentNodesIntoGroup(createEditingDocument(), createAggregateInput());
  const result = tryUngroupDocumentGroup(aggregated, 'root-group', 'group-missing');

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }

  assert.equal(result.reason, 'missing-target-group');
  assert.equal(ungroupDocumentGroup(aggregated, 'root-group', 'group-missing'), aggregated);
});

test('tryReparentDocumentNode moves a neuron into an existing group and updates its layout position', () => {
  const aggregated = aggregateDocumentNodesIntoGroup(createEditingDocument(), createAggregateInput());
  const result = tryReparentDocumentNode(aggregated, {
    nodeId: 'neuron-3',
    fromGroupId: 'root-group',
    toGroupId: 'group-1',
    nextPosition: { x: 40, y: 50 },
  });

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }

  const root = result.document.groups.find((group) => group.id === 'root-group');
  const group = result.document.groups.find((group) => group.id === 'group-1');
  assert.ok(root);
  assert.ok(group);
  assert.deepEqual(root.children, [{ scope: 'group', nodeId: 'group-1' }]);
  assert.deepEqual(group.children.at(-1), { scope: 'neuron', nodeId: 'neuron-3' });
  assert.deepEqual(result.document.layout?.nodes['neuron-3']?.position, { x: 40, y: 50 });
});

test('tryReparentDocumentNode moves a nested group back to parent scope', () => {
  const document = createEditingDocument({
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'group', nodeId: 'group-1' },
          { scope: 'neuron', nodeId: 'neuron-3' },
        ],
      },
      {
        id: 'group-1',
        label: '神经元组1',
        children: [{ scope: 'group', nodeId: 'group-2' }],
      },
      {
        id: 'group-2',
        label: '子组',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
        ],
      },
    ],
    layout: {
      'group-1': { position: { x: 120, y: 80 } },
      'group-2': { position: { x: 40, y: 50 } },
    },
  });

  const result = tryReparentDocumentNode(document, {
    nodeId: 'group-2',
    fromGroupId: 'group-1',
    toGroupId: 'root-group',
    nextPosition: { x: 360, y: 240 },
  });

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }

  const root = result.document.groups.find((group) => group.id === 'root-group');
  const parentGroup = result.document.groups.find((group) => group.id === 'group-1');
  assert.ok(root);
  assert.ok(parentGroup);
  assert.deepEqual(root.children, [
    { scope: 'group', nodeId: 'group-1' },
    { scope: 'neuron', nodeId: 'neuron-3' },
    { scope: 'group', nodeId: 'group-2' },
  ]);
  assert.deepEqual(parentGroup.children, []);
  assert.deepEqual(result.document.layout?.nodes['group-2']?.position, { x: 360, y: 240 });
});

test('tryReparentDocumentNode rejects moving a group into its own descendant and safe wrapper stays no-op', () => {
  const document = createEditingDocument({
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'group', nodeId: 'group-1' },
          { scope: 'neuron', nodeId: 'neuron-3' },
        ],
      },
      {
        id: 'group-1',
        label: '神经元组1',
        children: [{ scope: 'group', nodeId: 'group-2' }],
      },
      {
        id: 'group-2',
        label: '子组',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
        ],
      },
    ],
  });

  const result = tryReparentDocumentNode(document, {
    nodeId: 'group-1',
    fromGroupId: 'root-group',
    toGroupId: 'group-2',
  });

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }

  assert.equal(result.reason, 'cycle-detected');
  assert.equal(
    reparentDocumentNode(document, {
      nodeId: 'group-1',
      fromGroupId: 'root-group',
      toGroupId: 'group-2',
    }),
    document
  );
});

test('editing transforms reject malformed source documents with a missing root group', () => {
  const document = createEditingDocument();
  const invalidDocument: MatrixAgentDocument = {
    ...document,
    rootGroupId: 'root-missing',
  };

  const result = tryAggregateDocumentNodesIntoGroup(invalidDocument, createAggregateInput());

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }

  assert.equal(result.reason, 'invalid-document-structure');
  assert.equal(
    aggregateDocumentNodesIntoGroup(invalidDocument, createAggregateInput()),
    invalidDocument
  );
});

test('editing transforms reject malformed source documents with multiple neuron owners', () => {
  const document = createEditingDocument({
    groups: [
      {
        id: 'root-group',
        label: 'Root',
        children: [
          { scope: 'neuron', nodeId: 'neuron-1' },
          { scope: 'neuron', nodeId: 'neuron-2' },
          { scope: 'neuron', nodeId: 'neuron-3' },
        ],
      },
      {
        id: 'group-foreign',
        label: 'Foreign',
        children: [{ scope: 'neuron', nodeId: 'neuron-1' }],
      },
    ],
  });

  const result = tryAggregateDocumentNodesIntoGroup(document, createAggregateInput());

  assert.equal(result.ok, false);
  if (result.ok) {
    return;
  }

  assert.equal(result.reason, 'invalid-document-structure');
  assert.match(result.issues[0]?.message ?? '', /neuron-1/);
});
