import { expect, test } from '@playwright/test';
import { panNodeIntoView, rightClickAt, rightDragBetweenNodes } from './support/canvas';
import { closeModalIfOpen, openGraphEditor, openLinkDetailByDoubleClick } from './support/graph';
import { selectors } from './support/selectors';

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator(selectors.simulationCanvas)).toHaveAttribute('data-engine-ready', 'true');
  await openGraphEditor(page);
  await expect(page.locator(selectors.topologyBreadcrumbRoot)).toBeVisible();
});

const createClusterViaContextMenu = async (
  page: import('@playwright/test').Page,
  kind: 'E' | 'I',
  count: number,
  slot = 0
) => {
  const canvas = page.locator(selectors.topologyCanvas);
  const box = await canvas.boundingBox();
  // 画布右下空白区（种子布局的节点集中在左侧与中部）；多个簇按槽位纵向错开避免叠放
  const point = {
    x: (box?.x ?? 0) + (box?.width ?? 800) * 0.85,
    y: (box?.y ?? 0) + (box?.height ?? 600) * (0.8 - slot * 0.18),
  };
  await rightClickAt(page, point);
  await expect(page.locator('[data-testid="topology-context-menu"]')).toBeVisible();
  await page.locator(`[data-testid="topology-context-new-cluster-${kind.toLowerCase()}"]`).click();
  await expect(page.locator('[data-testid="cluster-create-dialog"]')).toBeVisible();
  await page.locator('[data-testid="cluster-create-count-input"]').fill(String(count));
  await page.locator('[data-testid="cluster-create-confirm"]').click();
  await expect(page.locator('[data-testid="cluster-create-dialog"]')).toHaveCount(0);
};

test('critical: cluster create via canvas context menu materializes a collapsed E cluster node', async ({ page }) => {
  const nodeCountBefore = Number(await page.locator(selectors.topologyNodeCount).textContent());

  await createClusterViaContextMenu(page, 'E', 6);

  await expect(page.locator('[data-testid^="topology-node-cluster-e-"]')).toHaveCount(1);
  // 折叠簇 = root 层新增 1 个视图节点；物化的 6 个神经元在矩阵与文档里，不在视图层
  await expect
    .poll(async () => Number(await page.locator(selectors.topologyNodeCount).textContent()))
    .toBe(nodeCountBefore + 1);
  // 运行时安装的神经元数随物化增长：2 个种子 + 6 个簇成员
  await expect
    .poll(async () => Number(await page.locator('[data-testid="graph-ir-installed-neuron-count"]').textContent()))
    .toBe(8);
});

test('critical: right-drag between collapsed clusters materializes a full connection aggregate link', async ({ page }) => {
  await createClusterViaContextMenu(page, 'E', 6);
  await createClusterViaContextMenu(page, 'I', 4, 1);
  await expect(page.locator('[data-testid^="topology-node-cluster-e-"]')).toHaveCount(1);
  await expect(page.locator('[data-testid^="topology-node-cluster-i-"]')).toHaveCount(1);

  const eBadge = page.locator('[data-testid^="topology-node-cluster-e-"]').first();
  const iBadge = page.locator('[data-testid^="topology-node-cluster-i-"]').first();
  const eNodeId = (await eBadge.getAttribute('data-testid') ?? '').replace('topology-node-cluster-e-', '');
  const iNodeId = (await iBadge.getAttribute('data-testid') ?? '').replace('topology-node-cluster-i-', '');

  // 新建簇落在画布右缘，先把两个簇节点平移进可视区再拖线
  await panNodeIntoView(page, `[data-testid="topology-node-${eNodeId}"]`);
  await panNodeIntoView(page, `[data-testid="topology-node-${iNodeId}"]`);

  await rightDragBetweenNodes(page, `[data-testid="topology-node-${eNodeId}"]`, `[data-testid="topology-node-${iNodeId}"]`);

  const aggregateLink = page.locator('[data-testid^="topology-link-aggregate:"]').first();
  await expect(aggregateLink).toHaveCount(1);

  // 双击聚合边：6×4=24 条成员边全部物化；聚合权重显示成员权重总和 24×0.75=18
  await openLinkDetailByDoubleClick(page, '[data-testid^="topology-link-aggregate:"]');
  await expect(page.locator('[data-testid="topology-aggregate-link-count"]')).toHaveText('24');
  await expect(page.locator('[data-testid="topology-aggregate-link-weight"]')).toHaveText('18');
  await closeModalIfOpen(page);
});

test('critical: cluster expansion reveals materialized member neurons', async ({ page }) => {
  await createClusterViaContextMenu(page, 'E', 6);
  const badge = page.locator('[data-testid^="topology-node-cluster-e-"]').first();
  const nodeId = (await badge.getAttribute('data-testid') ?? '').replace('topology-node-cluster-e-', '');

  await page.locator(`[data-testid="topology-node-${nodeId}"]`).click({ button: 'right' });
  await page.locator('[data-testid="topology-context-toggle-group"]').click();

  // 展开后簇内联出现 6 个成员神经元（DOM testid 使用节点 id，不带视图前缀）
  await expect(page.locator(`[data-testid="topology-node-${nodeId}-neuron-1"]`)).toBeVisible();
  await expect(page.locator(`[data-testid="topology-node-${nodeId}-neuron-6"]`)).toBeVisible();
});
