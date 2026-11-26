import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROJECT_REGISTRY_CORRUPT_STORAGE_KEY,
  PROJECT_REGISTRY_STORAGE_KEY,
  createProjectRecord,
  deleteProjectRecord,
  loadProjectRegistryWithStatus,
  pruneDanglingProjectRecords,
  saveProjectRegistry,
  touchProjectRecord,
  upsertProjectRecord,
  type ProjectRecord,
} from '../../src/storage/projectRegistryStorage';

class MemoryStorage {
  private values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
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
    value: { localStorage: storage },
  });
  return storage;
};

const sampleProject = (overrides: Partial<ProjectRecord> = {}): ProjectRecord =>
  createProjectRecord({
    name: '测试项目',
    worldEnvironmentId: 'plankton-field',
    agentTemplateId: 'e-i-cluster',
    brainId: 'agent-brain-1',
    ...overrides,
  });

test('project registry saves and reloads records through localStorage', () => {
  const storage = installMemoryLocalStorage();
  const project = sampleProject();

  saveProjectRegistry([project]);
  assert.ok(storage.getItem(PROJECT_REGISTRY_STORAGE_KEY));

  const loaded = loadProjectRegistryWithStatus();
  assert.equal(loaded.status.state, 'ok');
  assert.equal(loaded.projects.length, 1);
  assert.equal(loaded.projects[0].id, project.id);
  assert.equal(loaded.projects[0].brainId, 'agent-brain-1');
  assert.equal(loaded.projects[0].worldEnvironmentId, 'plankton-field');
});

test('project registry load isolates corrupt payloads and resets to empty', () => {
  const storage = installMemoryLocalStorage();
  storage.setItem(PROJECT_REGISTRY_STORAGE_KEY, '{not json');

  const loaded = loadProjectRegistryWithStatus();
  assert.equal(loaded.status.state, 'recovered');
  assert.equal(loaded.projects.length, 0);
  assert.equal(storage.getItem(PROJECT_REGISTRY_STORAGE_KEY), null);
  assert.ok(storage.getItem(PROJECT_REGISTRY_CORRUPT_STORAGE_KEY));
});

test('project registry load rejects non-canonical record shapes', () => {
  const storage = installMemoryLocalStorage();
  storage.setItem(
    PROJECT_REGISTRY_STORAGE_KEY,
    JSON.stringify({
      storageVersion: 1,
      savedAt: new Date().toISOString(),
      projects: [{ id: 'p1', name: '缺字段项目' }],
    })
  );

  const loaded = loadProjectRegistryWithStatus();
  assert.equal(loaded.status.state, 'recovered');
  assert.equal(loaded.projects.length, 0);
});

test('project record helpers create, upsert, touch, and delete', async () => {
  const first = sampleProject({ name: '项目一' });
  assert.equal(first.name, '项目一');
  assert.ok(first.id.length > 0);

  const second = sampleProject({ name: '项目二' });
  let projects = upsertProjectRecord([], first);
  projects = upsertProjectRecord(projects, second);
  assert.equal(projects.length, 2);

  // touch 依赖墙钟，跨毫秒后再断言，避免同毫秒时间戳偶发相等
  await new Promise((resolve) => setTimeout(resolve, 2));
  const touched = touchProjectRecord(first);
  assert.notEqual(touched.updatedAt, first.updatedAt);
  projects = upsertProjectRecord(projects, touched);
  assert.equal(projects.find((project) => project.id === first.id)?.updatedAt, touched.updatedAt);

  projects = deleteProjectRecord(projects, first.id);
  assert.equal(projects.length, 1);
  assert.equal(projects[0].id, second.id);
});

test('pruneDanglingProjectRecords drops projects whose brain no longer exists', () => {
  const keep = sampleProject({ name: '有效', brainId: 'brain-live' });
  const drop = sampleProject({ name: '悬空', brainId: 'brain-gone' });

  const { projects, prunedIds } = pruneDanglingProjectRecords(
    [keep, drop],
    new Set(['brain-live'])
  );
  assert.deepEqual(
    projects.map((project) => project.id),
    [keep.id]
  );
  assert.deepEqual(prunedIds, [drop.id]);

  const untouched = pruneDanglingProjectRecords([keep], new Set(['brain-live']));
  assert.equal(untouched.prunedIds.length, 0);
  assert.equal(untouched.projects.length, 1);
});

test('createProjectRecord trims empty names to fallback', () => {
  const project = sampleProject({ name: '   ' });
  assert.equal(project.name, '未命名项目');
});
