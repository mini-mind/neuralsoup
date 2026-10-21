import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeMatrixDocument, validateMatrixDocument } from '../../src/domain/brain';
import {
  HOST_ROOT_GROUP_ID,
  createVisionActionHostProfile,
  createVisionActionSeedAgentDocument,
  createVisionActionWorldRegistry,
} from '../../src/host';

const WORLD_REGISTRY = createVisionActionWorldRegistry();

test('vision-action host seed matrix document is valid and summarizes as a function of visionCells', () => {
  for (const visionCells of [0, 1, 4, 36]) {
    const document = createVisionActionSeedAgentDocument(visionCells, `Seed ${visionCells}`);

    assert.equal(document.schema, 'neuralsoup.matrix-agent');
    assert.equal(document.formatVersion, 1);
    assert.equal(document.metadata.name, `Seed ${visionCells}`);
    assert.equal(document.rootGroupId, HOST_ROOT_GROUP_ID);

    // 矩阵维度与节点数一致，行列序即节点序
    const size = document.nodes.length;
    assert.equal(size, 3 * visionCells + 5);
    assert.equal(document.chem.length, size);
    assert.equal(document.gap.length, size);
    assert.ok(document.chem.every((row) => row.length === size));
    assert.ok(document.gap.every((row) => row.length === size));

    assert.deepEqual(validateMatrixDocument(document, WORLD_REGISTRY), []);
    assert.deepEqual(summarizeMatrixDocument(document), {
      inputSignalCount: 3 * visionCells,
      outputSignalCount: 3,
      neuronCount: 2,
      connectionCount: 3 * visionCells + 4,
      chemEdgeCount: 3 * visionCells + 4,
      gapEdgeCount: 0,
    });
  }
});

test('vision-action host seed document wires inputs into neurons and neurons into bound action outputs', () => {
  const document = createVisionActionSeedAgentDocument(4, 'Seed Agent');

  const indexOf = new Map(document.nodes.map((node, index) => [node.id, index]));
  const neuron1 = indexOf.get('neuron-1');
  const neuron2 = indexOf.get('neuron-2');
  const moveForward = indexOf.get('output-move-forward');
  const turnLeft = indexOf.get('output-turn-left');
  const turnRight = indexOf.get('output-turn-right');
  assert.ok(neuron1 !== undefined && neuron2 !== undefined);
  assert.ok(moveForward !== undefined && turnLeft !== undefined && turnRight !== undefined);

  // 每个视觉细胞的 R/G 汇入 neuron-1，B 汇入 neuron-2
  for (let cellIndex = 0; cellIndex < 4; cellIndex += 1) {
    assert.equal(document.chem[indexOf.get(`vision-R-${cellIndex}`) as number][neuron1], 1);
    assert.equal(document.chem[indexOf.get(`vision-G-${cellIndex}`) as number][neuron1], 0.75);
    assert.equal(document.chem[indexOf.get(`vision-B-${cellIndex}`) as number][neuron2], 0.75);
  }

  // 读出边：neuron-1 → move-forward，neuron-2 → turn-left / turn-right
  assert.equal(document.chem[neuron1][moveForward], 1);
  assert.equal(document.chem[neuron2][turnLeft], 1);
  assert.equal(document.chem[neuron2][turnRight], 1);
  assert.equal(document.chem[neuron1][neuron2], 0.5);

  // 输入行是源（不能作为化学目标），输出列是汇（不能作为化学源）
  const inputIndexes = document.nodes
    .map((node, index) => (node.kind === 'input' ? index : -1))
    .filter((index) => index >= 0);
  const outputIndexes = document.nodes
    .map((node, index) => (node.kind === 'output' ? index : -1))
    .filter((index) => index >= 0);
  for (const inputIndex of inputIndexes) {
    assert.ok(document.chem.every((row) => row[inputIndex] === 0));
  }
  for (const outputIndex of outputIndexes) {
    assert.ok(document.chem[outputIndex].every((value) => value === 0));
  }
});

test('vision-action host seed layout persists only canonical document nodes', () => {
  const document = createVisionActionSeedAgentDocument(4, 'Seed Agent');
  const layoutNodeIds = new Set(Object.keys(document.layout?.nodes ?? {}));

  assert.equal(layoutNodeIds.has(document.rootGroupId), true);
  assert.equal(document.rootGroupId, 'root-group');
  assert.equal(layoutNodeIds.has('neuron-1'), true);
  assert.equal(layoutNodeIds.has('neuron-2'), true);
  assert.equal(layoutNodeIds.has('output-move-forward'), true);
  assert.equal([...layoutNodeIds].some((nodeId) => nodeId.startsWith('__body-vision-cell-')), false);
  assert.equal([...layoutNodeIds].some((nodeId) => nodeId.startsWith('core-')), false);
  assert.equal([...layoutNodeIds].filter((nodeId) => nodeId.startsWith('vision-')).length, 12);
});

test('custom movement bindings produce a seed document aligned with the injected host profile registry', () => {
  const hostProfile = createVisionActionHostProfile({
    turnLeft: 'yaw-left',
    moveForward: 'thrust',
    turnRight: 'yaw-right',
  });

  const document = hostProfile.createSeedAgentDocument(4, 'Custom Host Seed');

  assert.deepEqual(
    new Set(
      document.nodes
        .filter((node) => node.kind === 'output')
        .map((node) => (node.kind === 'output' ? node.target : ''))
    ),
    new Set(['action.yaw-left', 'action.thrust', 'action.yaw-right'])
  );
  assert.equal(
    document.nodes.some((node) => node.kind === 'output' && node.id === 'output-thrust'),
    true
  );

  const indexOf = new Map(document.nodes.map((node, index) => [node.id, index]));
  const neuron1 = indexOf.get('neuron-1');
  const thrust = indexOf.get('output-thrust');
  assert.ok(neuron1 !== undefined && thrust !== undefined);
  assert.equal(document.chem[neuron1][thrust], 1);

  assert.deepEqual(validateMatrixDocument(document, hostProfile.worldRegistry), []);
  assert.equal(summarizeMatrixDocument(document).outputSignalCount, 3);
});
