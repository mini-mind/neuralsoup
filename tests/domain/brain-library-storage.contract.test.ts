import test from 'node:test';
import assert from 'node:assert/strict';
import { createVisionActionSeedAgentDocument, createVisionActionWorldRegistry } from '../../src/host';
import {
  BRAIN_LIBRARY_CORRUPT_STORAGE_KEY,
  BRAIN_LIBRARY_STATUS_STORAGE_KEY,
  BRAIN_LIBRARY_STORAGE_KEY,
  loadBrainLibraryWithStatus,
  saveBrainLibrary,
} from '../../src/storage/brainLibraryStorage';
import {
  createBrainLibraryItemFromAgent,
  isValidBrainLibraryAgentPayload,
  renameBrainLibraryItem,
  upsertBrainLibraryItemAgent,
} from '../../src/storage/brainLibraryRecord';

const WORLD_REGISTRY = createVisionActionWorldRegistry();

const LEGACY_V1_STORAGE_KEY = 'neuralsoup.brain-library.v1';

const createCanonicalDocument = (visionCells: number, name: string) =>
  createVisionActionSeedAgentDocument(visionCells, name);

class MemoryStorage {
  private values = new Map<string, string>();
  public failWrites = false;

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) {
      throw new Error('quota exceeded');
    }

    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

const installMemoryLocalStorage = () => {
  const storage = new MemoryStorage();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: storage,
    },
  });
  return storage;
};

test('Brain Library storage saves and loads v2 matrix-document record payloads', () => {
  const storage = installMemoryLocalStorage();
  const record = createBrainLibraryItemFromAgent('Stored Brain', createCanonicalDocument(1, 'Stored Brain'), WORLD_REGISTRY);

  saveBrainLibrary([record], WORLD_REGISTRY);
  const rawValue = storage.getItem(BRAIN_LIBRARY_STORAGE_KEY);
  assert.ok(rawValue);
  const parsedRaw = JSON.parse(rawValue);
  assert.equal(parsedRaw.storageVersion, 2);
  assert.equal(parsedRaw.brains[0].agent.schema, 'neuralsoup.matrix-agent');
  assert.equal('packageVersion' in JSON.parse(rawValue).brains[0], false);
  assert.equal('metadata' in JSON.parse(rawValue).brains[0], false);

  const loaded = loadBrainLibraryWithStatus(WORLD_REGISTRY);
  assert.equal(loaded.status.state, 'ok');
  assert.equal(loaded.brains.length, 1);
  assert.equal(loaded.brains[0].agent.metadata.name, 'Stored Brain');
});

test('Brain Library record creation rejects invalid matrix documents instead of persisting a corrupt entry', () => {
  const invalidDocument = createCanonicalDocument(1, 'Invalid Brain');
  invalidDocument.nodes = invalidDocument.nodes.map((node) =>
    node.kind === 'output' ? { ...node, target: 'thruster.$1' } : node
  );

  assert.throws(
    () => createBrainLibraryItemFromAgent('Invalid Brain', invalidDocument, WORLD_REGISTRY),
    /当前矩阵式 Agent 文档无效/
  );
});

test('Brain Library storage quarantines corrupted JSON payloads', () => {
  const storage = installMemoryLocalStorage();
  storage.setItem(BRAIN_LIBRARY_STORAGE_KEY, '{broken');

  const loaded = loadBrainLibraryWithStatus(WORLD_REGISTRY);

  assert.equal(loaded.status.state, 'recovered');
  assert.match(loaded.status.message ?? '', /JSON 解析失败/);
  assert.equal(loaded.brains.length, 0);
  assert.equal(storage.getItem(BRAIN_LIBRARY_STORAGE_KEY), null);
  assert.ok(storage.getItem(BRAIN_LIBRARY_CORRUPT_STORAGE_KEY));
  assert.ok(storage.getItem(BRAIN_LIBRARY_STATUS_STORAGE_KEY));
  assert.equal(loadBrainLibraryWithStatus(WORLD_REGISTRY).status.state, 'recovered');
  assert.ok(storage.getItem(BRAIN_LIBRARY_STATUS_STORAGE_KEY));
  saveBrainLibrary([], WORLD_REGISTRY);
  assert.equal(storage.getItem(BRAIN_LIBRARY_STATUS_STORAGE_KEY), null);
});

test('Brain Library recovered status survives repeated reads until a successful save clears it', () => {
  const storage = installMemoryLocalStorage();
  storage.setItem(BRAIN_LIBRARY_STORAGE_KEY, '{broken');

  const firstLoad = loadBrainLibraryWithStatus(WORLD_REGISTRY);
  const secondLoad = loadBrainLibraryWithStatus(WORLD_REGISTRY);

  assert.equal(firstLoad.status.state, 'recovered');
  assert.equal(secondLoad.status.state, 'recovered');
  assert.ok(storage.getItem(BRAIN_LIBRARY_STATUS_STORAGE_KEY));

  saveBrainLibrary([], WORLD_REGISTRY);
  assert.equal(storage.getItem(BRAIN_LIBRARY_STATUS_STORAGE_KEY), null);
});

test('Brain Library storage rejects old array payloads instead of migrating implicitly', () => {
  const storage = installMemoryLocalStorage();
  const brain = createBrainLibraryItemFromAgent(
    'Old Array Brain',
    createCanonicalDocument(1, 'Old Array Brain'),
    WORLD_REGISTRY
  );
  storage.setItem(BRAIN_LIBRARY_STORAGE_KEY, JSON.stringify([brain]));

  const loaded = loadBrainLibraryWithStatus(WORLD_REGISTRY);

  assert.equal(loaded.status.state, 'recovered');
  assert.match(loaded.status.message ?? '', /存储格式无效/);
  assert.equal(loaded.brains.length, 0);
  assert.ok(storage.getItem(BRAIN_LIBRARY_CORRUPT_STORAGE_KEY));
});

test('Brain Library storage rejects legacy v1 envelopes without migration and leaves the v1 key untouched', () => {
  const storage = installMemoryLocalStorage();
  storage.setItem(LEGACY_V1_STORAGE_KEY, '{"storageVersion":1,"savedAt":"2026-01-01T00:00:00.000Z","brains":[]}');
  storage.setItem(
    BRAIN_LIBRARY_STORAGE_KEY,
    JSON.stringify({
      storageVersion: 1,
      savedAt: new Date().toISOString(),
      brains: [],
    })
  );

  const loaded = loadBrainLibraryWithStatus(WORLD_REGISTRY);

  assert.equal(loaded.status.state, 'recovered');
  assert.match(loaded.status.message ?? '', /存储格式无效/);
  assert.equal(loaded.brains.length, 0);
  assert.equal(storage.getItem(BRAIN_LIBRARY_STORAGE_KEY), null);
  assert.ok(storage.getItem(BRAIN_LIBRARY_CORRUPT_STORAGE_KEY));
  assert.ok(storage.getItem(LEGACY_V1_STORAGE_KEY));
  saveBrainLibrary([], WORLD_REGISTRY);
  assert.ok(storage.getItem(LEGACY_V1_STORAGE_KEY));
});

test('Brain Library storage rejects envelope payloads with unexpected top-level keys', () => {
  const storage = installMemoryLocalStorage();
  const brain = createBrainLibraryItemFromAgent(
    'Unexpected Envelope Key',
    createCanonicalDocument(1, 'Unexpected Envelope Key'),
    WORLD_REGISTRY
  );
  storage.setItem(
    BRAIN_LIBRARY_STORAGE_KEY,
    JSON.stringify({
      storageVersion: 2,
      savedAt: new Date().toISOString(),
      brains: [brain],
      dirty: true,
    })
  );

  const loaded = loadBrainLibraryWithStatus(WORLD_REGISTRY);

  assert.equal(loaded.status.state, 'recovered');
  assert.match(loaded.status.message ?? '', /存储格式无效/);
  assert.equal(loaded.brains.length, 0);
  assert.equal(storage.getItem(BRAIN_LIBRARY_STORAGE_KEY), null);
  assert.ok(storage.getItem(BRAIN_LIBRARY_CORRUPT_STORAGE_KEY));
});

test('Brain Library storage quarantines structurally invalid non-canonical payloads', () => {
  const storage = installMemoryLocalStorage();
  storage.setItem(
    BRAIN_LIBRARY_STORAGE_KEY,
    JSON.stringify({
      storageVersion: 2,
      savedAt: new Date().toISOString(),
      brains: [
        {
          packageVersion: 1,
          metadata: {
            id: 'broken-agent',
            name: 'Broken Agent',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          agent: {
            version: 1,
          },
        },
      ],
    })
  );

  const loaded = loadBrainLibraryWithStatus(WORLD_REGISTRY);

  assert.equal(loaded.status.state, 'recovered');
  assert.match(loaded.status.message ?? '', /存储格式无效/);
  assert.equal(loaded.brains.length, 0);
  assert.equal(storage.getItem(BRAIN_LIBRARY_STORAGE_KEY), null);
  assert.ok(storage.getItem(BRAIN_LIBRARY_CORRUPT_STORAGE_KEY));
});

test('Brain Library storage rejects canonical records with unexpected top-level keys', () => {
  const storage = installMemoryLocalStorage();
  storage.setItem(
    BRAIN_LIBRARY_STORAGE_KEY,
    JSON.stringify({
      storageVersion: 2,
      savedAt: new Date().toISOString(),
      brains: [
        {
          agent: createCanonicalDocument(1, 'Record Dirty Key'),
          dirty: true,
        },
      ],
    })
  );

  const loaded = loadBrainLibraryWithStatus(WORLD_REGISTRY);

  assert.equal(loaded.status.state, 'recovered');
  assert.match(loaded.status.message ?? '', /存储格式无效/);
  assert.equal(loaded.brains.length, 0);
  assert.equal(storage.getItem(BRAIN_LIBRARY_STORAGE_KEY), null);
  assert.ok(storage.getItem(BRAIN_LIBRARY_CORRUPT_STORAGE_KEY));
});

test('Brain Library storage reports LocalStorage capacity write failures', () => {
  const storage = installMemoryLocalStorage();
  storage.failWrites = true;
  const record = createBrainLibraryItemFromAgent('Too Large', createCanonicalDocument(1, 'Too Large'), WORLD_REGISTRY);

  assert.throws(
    () => saveBrainLibrary([record], WORLD_REGISTRY),
    /Brain Library 保存失败：quota exceeded/
  );
});

test('Brain Library save rejects records with unexpected top-level keys instead of persisting them', () => {
  installMemoryLocalStorage();
  const record = createBrainLibraryItemFromAgent(
    'Save Dirty Key',
    createCanonicalDocument(1, 'Save Dirty Key'),
    WORLD_REGISTRY
  );
  const dirtyRecord = {
    ...record,
    dirty: true,
  };

  assert.throws(
    () => saveBrainLibrary([dirtyRecord as unknown as typeof record], WORLD_REGISTRY),
    /存储记录仅允许顶层 agent/
  );
});

test('Brain Library storage rejects canonical-envelope payloads when the document is non-canonical', () => {
  const storage = installMemoryLocalStorage();
  const document = createCanonicalDocument(2, 'Canonical Rewrite');
  const rawStoredRecord = structuredClone({ agent: document });

  rawStoredRecord.agent.layout ??= { nodes: {} };
  (rawStoredRecord.agent.layout.nodes as Record<string, Record<string, unknown>>)['neuron-1'] = {
    ...((rawStoredRecord.agent.layout.nodes as Record<string, Record<string, unknown>>)['neuron-1'] ?? {}),
    position: { x: 50, y: 150 },
    collapsed: false,
    size: { width: 999, height: 777 },
    expanded: true,
  };
  (rawStoredRecord.agent.layout as typeof rawStoredRecord.agent.layout & {
    viewportByGroupId?: Record<string, { x: number; y: number; scale: number }>;
  }).viewportByGroupId = {
    root: { x: 12, y: 34, scale: 1.5 },
  };

  storage.setItem(
    BRAIN_LIBRARY_STORAGE_KEY,
    JSON.stringify({
      storageVersion: 2,
      savedAt: new Date().toISOString(),
      brains: [rawStoredRecord],
    })
  );

  const loaded = loadBrainLibraryWithStatus(WORLD_REGISTRY);

  assert.equal(loaded.status.state, 'recovered');
  assert.match(loaded.status.message ?? '', /仅支持当前矩阵式 Agent 文档规范/);
  assert.equal(loaded.brains.length, 0);
  assert.equal(storage.getItem(BRAIN_LIBRARY_STORAGE_KEY), null);
  assert.ok(storage.getItem(BRAIN_LIBRARY_CORRUPT_STORAGE_KEY));
});

test('Brain Library record creation rejects non-canonical layout fields instead of stripping them', () => {
  const document = createCanonicalDocument(1, 'Layout Payload Validation');
  const candidate = {
    ...document,
    layout: {
      nodes: {
        ...(document.layout?.nodes ?? {}),
      },
      viewportByGroupId: {
        root: { x: 10, y: 20, scale: 1.2 },
      },
    },
  } as typeof document & {
    layout: typeof document.layout & {
      viewportByGroupId: Record<string, { x: number; y: number; scale: number }>;
    };
  };

  assert.equal(isValidBrainLibraryAgentPayload(candidate, WORLD_REGISTRY), false);
  assert.throws(
    () => createBrainLibraryItemFromAgent('Normalized Layout', candidate, WORLD_REGISTRY),
    /仅支持当前矩阵式 Agent 文档规范/
  );
});

test('Brain Library canonical layout accepts cluster view metadata and rejects invalid kinds', () => {
  const document = createCanonicalDocument(1, 'Cluster Layout Payload');
  const withCluster = {
    ...document,
    layout: {
      nodes: {
        ...(document.layout?.nodes ?? {}),
        'cluster-e1': { position: { x: 40, y: 60 }, cluster: { kind: 'E' as const } },
      },
    },
  };

  assert.equal(isValidBrainLibraryAgentPayload(withCluster, WORLD_REGISTRY), true);
  assert.doesNotThrow(() => {
    createBrainLibraryItemFromAgent('Cluster Layout Brain', withCluster, WORLD_REGISTRY);
  });

  const badKind = {
    ...document,
    layout: {
      nodes: {
        'cluster-e1': { cluster: { kind: 'excitatory' } },
      },
    },
  };
  assert.equal(isValidBrainLibraryAgentPayload(badKind, WORLD_REGISTRY), false);

  const leakedField = {
    ...document,
    layout: {
      nodes: {
        'cluster-e1': { cluster: { kind: 'E', jitter: 0.2 } },
      },
    },
  };
  assert.equal(isValidBrainLibraryAgentPayload(leakedField, WORLD_REGISTRY), false);
});

test('Brain Library canonical record storage rejects leaked non-canonical document fields on load', () => {
  const storage = installMemoryLocalStorage();
  const document = createCanonicalDocument(2, 'Canonical Legacy Leak');
  const leakedDocument = {
    ...document,
    body: {
      visionCellCount: 2,
    },
  };

  storage.setItem(
    BRAIN_LIBRARY_STORAGE_KEY,
    JSON.stringify({
      storageVersion: 2,
      savedAt: new Date().toISOString(),
      brains: [
        {
          agent: leakedDocument,
        },
      ],
    })
  );

  const loaded = loadBrainLibraryWithStatus(WORLD_REGISTRY);

  assert.equal(loaded.status.state, 'recovered');
  assert.match(loaded.status.message ?? '', /仅支持当前矩阵式 Agent 文档规范/);
  assert.equal(loaded.brains.length, 0);
  assert.equal(storage.getItem(BRAIN_LIBRARY_STORAGE_KEY), null);
  assert.ok(storage.getItem(BRAIN_LIBRARY_CORRUPT_STORAGE_KEY));
});

test('Brain Library storage rejects matrix shape mismatches even when other fields look canonical', () => {
  const storage = installMemoryLocalStorage();
  const document = createCanonicalDocument(1, 'Broken Matrix Shape');
  const brokenDocument = {
    ...document,
    chem: [...document.chem, Array.from({ length: document.nodes.length + 1 }, () => 0)],
  };

  storage.setItem(
    BRAIN_LIBRARY_STORAGE_KEY,
    JSON.stringify({
      storageVersion: 2,
      savedAt: new Date().toISOString(),
      brains: [
        {
          agent: brokenDocument,
        },
      ],
    })
  );

  const loaded = loadBrainLibraryWithStatus(WORLD_REGISTRY);

  assert.equal(loaded.status.state, 'recovered');
  assert.match(loaded.status.message ?? '', /仅支持当前矩阵式 Agent 文档规范/);
  assert.equal(loaded.brains.length, 0);
  assert.ok(storage.getItem(BRAIN_LIBRARY_CORRUPT_STORAGE_KEY));
});

test('renameBrainLibraryItem updates canonical agent metadata only once', () => {
  const record = createBrainLibraryItemFromAgent('Rename Source', createCanonicalDocument(1, 'Rename Source'), WORLD_REGISTRY);

  const [renamed] = renameBrainLibraryItem([record], record.agent.metadata.id, 'Renamed Brain');
  assert.ok(renamed);
  assert.equal(renamed.agent.metadata.name, 'Renamed Brain');
});

test('upsertBrainLibraryItemAgent updates canonical agent metadata timestamps', () => {
  const record = createBrainLibraryItemFromAgent('Upsert Source', createCanonicalDocument(1, 'Upsert Source'), WORLD_REGISTRY);
  const replacement = createBrainLibraryItemFromAgent(
    'Replacement Draft',
    createCanonicalDocument(1, 'Replacement Draft'),
    WORLD_REGISTRY
  ).agent;

  const [updated] = upsertBrainLibraryItemAgent(
    [record],
    record.agent.metadata.id,
    replacement,
    WORLD_REGISTRY,
    '2026-05-23T04:30:00.000Z'
  );
  assert.ok(updated);
  assert.equal(updated.agent.metadata.updatedAt, '2026-05-23T04:30:00.000Z');
});
