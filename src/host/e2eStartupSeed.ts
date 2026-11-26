import {
  createVisionActionHostProfile,
  createVisionActionWorldRegistry,
} from './visionActionProfile';
import { DEFAULT_AGENT_TEMPLATE_ID, findAgentTemplateById } from './agentTemplates';
import { createBrainLibraryItemFromAgent } from '../storage/brainLibraryRecord';
import { loadBrainLibraryWithStatus, saveBrainLibrary } from '../storage/brainLibraryStorage';
import {
  createProjectRecord,
  loadProjectRegistryWithStatus,
  saveProjectRegistry,
} from '../storage/projectRegistryStorage';

/**
 * E2E 启动播种：页面脚本加载阶段（React 渲染前）同步写入默认项目与对应 brain。
 * 必须同步完成——放 React effect 里会与测试改写 localStorage 的时机竞争，
 * 曾出现"播种落盘覆盖测试写入的损坏载荷"导致恢复流程用例偶发失败。
 * 走真实的模板工厂与存储层；Brain 库刚从损坏恢复时跳过，保留空库+恢复提示状态。
 */

export const E2E_DEFAULT_PROJECT_NAME = 'E2E 默认项目';

export const seedE2EDefaultProject = (): void => {
  if (typeof window === 'undefined') {
    return;
  }

  const registryLoad = loadProjectRegistryWithStatus();
  if (registryLoad.projects.length > 0) {
    return;
  }

  const libraryLoad = loadBrainLibraryWithStatus(createVisionActionWorldRegistry());
  if (libraryLoad.status.state === 'recovered') {
    return;
  }

  const hostProfile = createVisionActionHostProfile();
  const template = findAgentTemplateById(DEFAULT_AGENT_TEMPLATE_ID);
  if (!template) {
    return;
  }

  const agentDocument = template.createDocument(36, E2E_DEFAULT_PROJECT_NAME);
  const brain = createBrainLibraryItemFromAgent(
    E2E_DEFAULT_PROJECT_NAME,
    agentDocument,
    hostProfile.worldRegistry
  );
  saveBrainLibrary([...libraryLoad.brains, brain], hostProfile.worldRegistry);

  const project = createProjectRecord({
    name: E2E_DEFAULT_PROJECT_NAME,
    worldEnvironmentId: 'plankton-field',
    agentTemplateId: DEFAULT_AGENT_TEMPLATE_ID,
    brainId: brain.agent.metadata.id,
  });
  saveProjectRegistry([project]);
  window.localStorage.setItem('neuralsoup.project-registry.v1.active', project.id);
};
