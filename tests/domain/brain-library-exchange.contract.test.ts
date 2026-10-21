import test from 'node:test';
import assert from 'node:assert/strict';
import { createVisionActionSeedAgentDocument, createVisionActionWorldRegistry } from '../../src/host';
import type { MatrixAgentDocument } from '../../src/domain/brain';
import { createBrainLibraryItemFromAgent } from '../../src/storage/brainLibraryRecord';
import {
  encodeBrainLibraryRecordForExchange,
  normalizeImportedBrainExchange,
} from '../../src/storage/brainLibraryExchange';

const WORLD_REGISTRY = createVisionActionWorldRegistry();

const createMatrixDocument = (name: string, visionCells: number): MatrixAgentDocument =>
  createVisionActionSeedAgentDocument(visionCells, name);

test('Brain Library default exchange payload is matrix-document-native and round-trips through import normalization', () => {
  const document = createMatrixDocument('Roundtrip Brain', 1);
  const record = createBrainLibraryItemFromAgent('Roundtrip Brain', document, WORLD_REGISTRY);
  const exported = encodeBrainLibraryRecordForExchange(record);
  const normalized = normalizeImportedBrainExchange(exported, WORLD_REGISTRY, {
    existingIds: [],
  });

  assert.ok(normalized);
  assert.equal(exported.version, 3);
  assert.equal(exported.kind, 'neuralsoup-matrix-agent');
  assert.equal(normalized.agent.metadata.name, 'Roundtrip Brain');
  assert.equal(normalized.agent.schema, 'neuralsoup.matrix-agent');
  assert.equal(normalized.agent.metadata.id, record.agent.metadata.id);
  assert.deepEqual(normalized.agent.nodes, record.agent.nodes);
  assert.deepEqual(normalized.agent.chem, record.agent.chem);
  assert.equal('body' in JSON.parse(JSON.stringify(exported)).agent, false);
  assert.equal('connections' in JSON.parse(JSON.stringify(exported)).agent, false);
});

test('Brain Library import normalization re-ids on collision with existing library ids', () => {
  const document = createMatrixDocument('Collision Brain', 1);
  const record = createBrainLibraryItemFromAgent('Collision Brain', document, WORLD_REGISTRY);
  const exported = encodeBrainLibraryRecordForExchange(record);

  const normalized = normalizeImportedBrainExchange(exported, WORLD_REGISTRY, {
    name: 'Collision Brain',
    existingIds: [record.agent.metadata.id],
  });

  assert.ok(normalized);
  assert.notEqual(normalized.agent.metadata.id, record.agent.metadata.id);
  assert.equal(normalized.agent.metadata.name, 'Collision Brain');
});

test('Brain Library default import normalization rejects non-current package envelopes', () => {
  const document = createMatrixDocument('Import Source', 1);
  const legacyV2Envelope = {
    version: 2,
    kind: 'neuralsoup-agent',
    agent: document,
  };
  const normalizedLegacy = normalizeImportedBrainExchange(legacyV2Envelope, WORLD_REGISTRY, {
    name: 'Imported Brain',
    existingIds: [document.metadata.id],
  });

  assert.equal(normalizedLegacy, null);

  const oldPackage = {
    packageVersion: 1,
    metadata: { ...document.metadata },
    agent: document,
  };
  assert.equal(normalizeImportedBrainExchange(oldPackage, WORLD_REGISTRY, { existingIds: [] }), null);
});

test('Brain Library default import normalization rejects envelopes without required top-level metadata', () => {
  const document = createMatrixDocument('Import Without Envelope Metadata', 1);
  const normalized = normalizeImportedBrainExchange({
    version: 3,
    agent: document,
  }, WORLD_REGISTRY);

  assert.equal(normalized, null);
});

test('Brain Library default import normalization rejects envelopes that mix current shape with unrelated top-level metadata', () => {
  const document = createMatrixDocument('Hybrid Legacy Metadata', 1);
  const normalized = normalizeImportedBrainExchange({
    version: 3,
    kind: 'neuralsoup-matrix-agent',
    metadata: { ...document.metadata },
    agent: document,
  }, WORLD_REGISTRY);

  assert.equal(normalized, null);
});

test('Brain Library default import normalization rejects envelopes whose document fails registry validation', () => {
  const document = createMatrixDocument('Invalid Exchange Payload', 1);
  const invalidDocument: MatrixAgentDocument = {
    ...document,
    nodes: document.nodes.map((node) =>
      node.kind === 'output' ? { ...node, target: 'action.strafe-left' } : node
    ),
  };
  const normalized = normalizeImportedBrainExchange({
    version: 3,
    kind: 'neuralsoup-matrix-agent',
    agent: invalidDocument,
  }, WORLD_REGISTRY);

  assert.equal(normalized, null);
});
