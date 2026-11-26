import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLUSTER_NEURON_PARAM_PRESETS,
  appendNeuronCluster,
  collectGroupNeuronMemberIds,
  collectMatrixDocumentIssues,
  connectNeuronClustersFully,
  createSeededRandom,
  isNeuronNode,
  resolveClusterKindFromLayout,
  sampleClusterNeuronParams,
  validateMatrixDocument,
} from '../../src/domain/brain';
import {
  HOST_ROOT_GROUP_ID,
  createVisionActionSeedAgentDocument,
  createVisionActionWorldRegistry,
} from '../../src/host';

const WORLD_REGISTRY = createVisionActionWorldRegistry();

const createBaseDocument = () => createVisionActionSeedAgentDocument(2, 'Cluster Test Base');

const appendCluster = (document: Parameters<typeof appendNeuronCluster>[0], overrides = {}) =>
  appendNeuronCluster(document, {
    parentGroupId: HOST_ROOT_GROUP_ID,
    clusterGroupId: 'cluster-e1',
    label: 'E簇1',
    distribution: { kind: 'E', jitter: 0 },
    count: 4,
    position: { x: 100, y: 120 },
    seed: 12345,
    ...overrides,
  });

test('sampleClusterNeuronParams samples deterministically within jitter bounds', () => {
  const jitter = 0.2;
  const sampled = sampleClusterNeuronParams({ kind: 'E', jitter }, createSeededRandom(7));
  const base = CLUSTER_NEURON_PARAM_PRESETS.E;

  // 乘性抖动边界随基数符号翻转（c = -65 为负），取 [min, max] 闭区间
  const jitterBounds = (paramBase: number): [number, number] => [
    Math.min(paramBase * (1 - jitter), paramBase * (1 + jitter)),
    Math.max(paramBase * (1 - jitter), paramBase * (1 + jitter)),
  ];
  for (const key of ['a', 'b', 'c', 'd'] as const) {
    const [lower, upper] = jitterBounds(base[key]);
    assert.ok(sampled[key] >= lower - 1e-9, `${key} 下界`);
    assert.ok(sampled[key] <= upper + 1e-9, `${key} 上界`);
  }
  assert.ok(sampled.threshold >= base.threshold - 1e-9);
  assert.ok(sampled.threshold <= base.threshold * (1 + jitter) + 1e-9);
  assert.ok(sampled.initialV >= -70 && sampled.initialV <= -60);

  // 同 seed 同结果；不同 seed 至少有一项不同
  const again = sampleClusterNeuronParams({ kind: 'E', jitter }, createSeededRandom(7));
  assert.deepEqual(again, sampled);
  const other = sampleClusterNeuronParams({ kind: 'E', jitter }, createSeededRandom(8));
  assert.ok(JSON.stringify(other) !== JSON.stringify(sampled));

  // jitter=0 严格等于预设基线；initialV 按设计独立于 jitter 始终采样
  const exact = sampleClusterNeuronParams({ kind: 'I', jitter: 0 }, createSeededRandom(1));
  assert.deepEqual(
    { a: exact.a, b: exact.b, c: exact.c, d: exact.d, threshold: exact.threshold },
    CLUSTER_NEURON_PARAM_PRESETS.I
  );
  assert.ok(exact.initialV >= -70 && exact.initialV <= -60);
});

test('appendNeuronCluster materializes cluster neurons with matrix growth and valid structure', () => {
  const base = createBaseDocument();
  const baseSize = base.nodes.length;
  const result = appendCluster(base, { distribution: { kind: 'E', jitter: 0.1 } });

  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }

  const { document, neuronIds } = result;
  assert.equal(document.nodes.length, baseSize + 4);
  assert.equal(neuronIds.length, 4);
  assert.deepEqual(
    collectGroupNeuronMemberIds(document, 'cluster-e1'),
    neuronIds,
    '簇分组神经元闭包应恰为物化成员'
  );

  // 矩阵同步扩缩
  assert.equal(document.chem.length, baseSize + 4);
  assert.ok(document.chem.every((row) => row.length === baseSize + 4));
  assert.equal(document.gap.length, baseSize + 4);

  // 新增行列全零：簇创建只物化节点，不写连接
  for (const id of neuronIds) {
    const index = document.nodes.findIndex((node) => node.id === id);
    const node = document.nodes[index];
    assert.ok(isNeuronNode(node));
    if (isNeuronNode(node)) {
      assert.equal(node.params.a > 0, true);
    }
    assert.ok(document.chem[index].every((value) => value === 0));
    assert.ok(document.chem.every((row) => row[index] === 0));
  }

  // 分组树：簇挂在 root 下，成员只归簇组；E/I 视图标识写入 layout
  const rootGroup = document.groups.find((group) => group.id === HOST_ROOT_GROUP_ID);
  assert.ok(rootGroup?.children.some((child) => child.scope === 'group' && child.nodeId === 'cluster-e1'));
  assert.equal(resolveClusterKindFromLayout(document, 'cluster-e1'), 'E');
  assert.equal(resolveClusterKindFromLayout(document, HOST_ROOT_GROUP_ID), null);

  // 成员有网格局部坐标，物化结果通过全量校验
  for (const id of neuronIds) {
    assert.ok(document.layout?.nodes[id]?.position);
  }
  assert.deepEqual(collectMatrixDocumentIssues(document), []);
  assert.deepEqual(validateMatrixDocument(document, WORLD_REGISTRY), []);

  // 纯函数：入参文档不被修改
  assert.equal(base.nodes.length, baseSize);
  assert.equal(base.groups.length, 1);
});

test('appendNeuronCluster rejects invalid inputs', () => {
  const base = createBaseDocument();

  const badCount = appendCluster(base, { count: 0 });
  assert.equal(badCount.ok, false);

  const badJitter = appendCluster(base, { distribution: { kind: 'E', jitter: 1.5 } });
  assert.equal(badJitter.ok, false);

  const badParent = appendCluster(base, { parentGroupId: 'missing-group' });
  assert.equal(badParent.ok, false);

  const duplicated = appendCluster(base, { clusterGroupId: HOST_ROOT_GROUP_ID });
  assert.equal(duplicated.ok, false);
});

test('connectNeuronClustersFully writes a dense signed chem block and keeps gap untouched', () => {
  const withE = appendCluster(createBaseDocument(), {
    clusterGroupId: 'cluster-e1',
    distribution: { kind: 'E', jitter: 0 },
  });
  assert.equal(withE.ok, true);
  if (!withE.ok) {
    return;
  }
  const withBoth = appendCluster(withE.document, {
    clusterGroupId: 'cluster-i1',
    label: 'I簇1',
    distribution: { kind: 'I', jitter: 0 },
  });
  assert.equal(withBoth.ok, true);
  if (!withBoth.ok) {
    return;
  }
  const document = withBoth.document;
  const gapBefore = JSON.stringify(document.gap);

  const linked = connectNeuronClustersFully(document, {
    sourceGroupId: 'cluster-e1',
    targetGroupId: 'cluster-i1',
    weight: 0.75,
  });
  assert.equal(linked.ok, true);
  if (!linked.ok) {
    return;
  }

  const eMembers = collectGroupNeuronMemberIds(document, 'cluster-e1');
  const iMembers = collectGroupNeuronMemberIds(document, 'cluster-i1');
  assert.equal(linked.writtenCount, eMembers.length * iMembers.length);

  const indexOf = new Map(linked.document.nodes.map((node, index) => [node.id, index]));
  for (const sourceId of eMembers) {
    for (const targetId of iMembers) {
      assert.equal(linked.document.chem[indexOf.get(sourceId)!][indexOf.get(targetId)!], 0.75);
    }
  }
  // 反向（I→E）保持 0：全连接是有向块
  for (const sourceId of iMembers) {
    for (const targetId of eMembers) {
      assert.equal(linked.document.chem[indexOf.get(sourceId)!][indexOf.get(targetId)!], 0);
    }
  }
  assert.equal(JSON.stringify(linked.document.gap), gapBefore);
  assert.deepEqual(validateMatrixDocument(linked.document, WORLD_REGISTRY), []);

  // 已有条目被覆写为统一权重；重复执行幂等
  const again = connectNeuronClustersFully(linked.document, {
    sourceGroupId: 'cluster-e1',
    targetGroupId: 'cluster-i1',
    weight: 0.75,
  });
  assert.equal(again.ok, true);
  if (again.ok) {
    assert.deepEqual(again.document.chem, linked.document.chem);
  }
});

test('connectNeuronClustersFully supports recurrent self-connection with zero diagonal', () => {
  const created = appendCluster(createBaseDocument());
  assert.equal(created.ok, true);
  if (!created.ok) {
    return;
  }

  const recurrent = connectNeuronClustersFully(created.document, {
    sourceGroupId: 'cluster-e1',
    targetGroupId: 'cluster-e1',
    weight: 0.5,
  });
  assert.equal(recurrent.ok, true);
  if (!recurrent.ok) {
    return;
  }

  const indexOf = new Map(recurrent.document.nodes.map((node, index) => [node.id, index]));
  const recurrentChem = recurrent.document.chem;
  for (const sourceId of created.neuronIds) {
    for (const targetId of created.neuronIds) {
      const entry: number = recurrentChem[indexOf.get(sourceId)!][indexOf.get(targetId)!];
      assert.equal(entry, sourceId === targetId ? 0 : 0.5);
    }
  }
  assert.equal(recurrent.writtenCount, created.neuronIds.length * (created.neuronIds.length - 1));
  assert.deepEqual(validateMatrixDocument(recurrent.document, WORLD_REGISTRY), []);
});

test('connectNeuronClustersFully rejects empty neuron closures and invalid weights', () => {
  const base = createBaseDocument();

  // 空分组闭包（无神经元）
  const emptyGroupDoc = {
    ...base,
    groups: [
      ...base.groups,
      { id: 'empty-group', label: '空组', children: [] },
    ],
  };
  const emptyClosure = connectNeuronClustersFully(emptyGroupDoc, {
    sourceGroupId: 'empty-group',
    targetGroupId: HOST_ROOT_GROUP_ID,
    weight: 1,
  });
  assert.equal(emptyClosure.ok, false);

  const zeroWeight = connectNeuronClustersFully(base, {
    sourceGroupId: HOST_ROOT_GROUP_ID,
    targetGroupId: HOST_ROOT_GROUP_ID,
    weight: 0,
  });
  assert.equal(zeroWeight.ok, false);

  const missingGroup = connectNeuronClustersFully(base, {
    sourceGroupId: 'missing',
    targetGroupId: HOST_ROOT_GROUP_ID,
    weight: 1,
  });
  assert.equal(missingGroup.ok, false);
});

test('collectGroupNeuronMemberIds skips signals and nested groups follow recursion', () => {
  const created = appendCluster(createBaseDocument());
  assert.equal(created.ok, true);
  if (!created.ok) {
    return;
  }
  // root 闭包含簇成员 + 两个种子神经元，不含输入/输出信号
  const rootMembers = collectGroupNeuronMemberIds(created.document, HOST_ROOT_GROUP_ID);
  assert.deepEqual(
    new Set(rootMembers),
    new Set([...created.neuronIds, 'neuron-1', 'neuron-2'])
  );
});
