import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectGroupNeuronMemberIds,
  validateMatrixDocument,
} from '../../src/domain/brain';
import { createVisionActionWorldRegistry } from '../../src/host';
import {
  AGENT_TEMPLATES,
  DEFAULT_AGENT_TEMPLATE_ID,
  findAgentTemplateById,
} from '../../src/host/agentTemplates';

const WORLD_REGISTRY = createVisionActionWorldRegistry();

test('agent template registry exposes unique ids and finds the default template', () => {
  const ids = AGENT_TEMPLATES.map((template) => template.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(findAgentTemplateById(DEFAULT_AGENT_TEMPLATE_ID));
  assert.equal(findAgentTemplateById('missing-template'), null);
});

test('every agent template materializes a valid document for several vision cell counts', () => {
  for (const template of AGENT_TEMPLATES) {
    for (const visionCells of [0, 2, 36]) {
      const document = template.createDocument(visionCells, `模板 ${template.id} ${visionCells}`);
      assert.deepEqual(
        validateMatrixDocument(document, WORLD_REGISTRY),
        [],
        `${template.id} / visionCells=${visionCells} 应通过全量校验`
      );
      assert.equal(document.metadata.name, `模板 ${template.id} ${visionCells}`);
    }
  }
});

test('e-i-cluster template materializes E/I clusters with full wiring', () => {
  const template = findAgentTemplateById('e-i-cluster');
  assert.ok(template);
  if (!template) {
    return;
  }

  const visionCells = 4;
  const document = template.createDocument(visionCells, 'E/I 模板');
  const indexOf = new Map(document.nodes.map((node, index) => [node.id, index]));

  const eMembers = collectGroupNeuronMemberIds(document, 'cluster-e');
  const iMembers = collectGroupNeuronMemberIds(document, 'cluster-i');
  assert.equal(eMembers.length, 8);
  assert.equal(iMembers.length, 4);

  // 种子神经元被移除
  assert.equal(indexOf.has('neuron-1'), false);
  assert.equal(indexOf.has('neuron-2'), false);

  // 视觉输入 → E 全连接（4 cells × 3 channels × 8 = 96 条，增益 1）
  const inputIds = document.nodes.filter((node) => node.kind === 'input').map((node) => node.id);
  assert.equal(inputIds.length, 3 * visionCells);
  for (const inputId of inputIds) {
    for (const memberId of eMembers) {
      assert.equal(document.chem[indexOf.get(inputId)!][indexOf.get(memberId)!], 1);
    }
    // 输入不直接进 I 簇、不直连输出
    for (const memberId of iMembers) {
      assert.equal(document.chem[indexOf.get(inputId)!][indexOf.get(memberId)!], 0);
    }
  }

  // E → 输出（3 个动作各权重 1）
  const outputIds = document.nodes.filter((node) => node.kind === 'output').map((node) => node.id);
  assert.equal(outputIds.length, 3);
  for (const memberId of eMembers) {
    for (const outputId of outputIds) {
      assert.equal(document.chem[indexOf.get(memberId)!][indexOf.get(outputId)!], 1);
    }
  }

  // E→I 全连接 0.75；I→E 回返抑制 -0.4；对角为 0
  for (const sourceId of eMembers) {
    for (const targetId of iMembers) {
      assert.equal(document.chem[indexOf.get(sourceId)!][indexOf.get(targetId)!], 0.75);
    }
  }
  for (const sourceId of iMembers) {
    for (const targetId of eMembers) {
      assert.equal(document.chem[indexOf.get(sourceId)!][indexOf.get(targetId)!], -0.4);
    }
  }

  // E/I 簇视图标识写入布局
  assert.equal(document.layout?.nodes['cluster-e']?.cluster?.kind, 'E');
  assert.equal(document.layout?.nodes['cluster-i']?.cluster?.kind, 'I');

  assert.deepEqual(validateMatrixDocument(document, WORLD_REGISTRY), []);
});

test('templates are deterministic apart from ids and timestamps', () => {
  const template = findAgentTemplateById('e-i-cluster');
  assert.ok(template);
  if (!template) {
    return;
  }

  const stripVolatile = (document: ReturnType<typeof template.createDocument>) => {
    const json = JSON.stringify(document);
    return json
      .replace(/("metadata":\{"id":")[^"]+/g, '$1agent-X')
      .replace(/(createdAt|updatedAt)":"[^"]+"/g, '$1":"T"');
  };

  assert.equal(stripVolatile(template.createDocument(4, 'A')), stripVolatile(template.createDocument(4, 'A')));
  assert.notEqual(stripVolatile(template.createDocument(4, 'A')), stripVolatile(template.createDocument(5, 'A')));
});
