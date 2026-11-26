import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { doubleClickNode, getLocatorBox, rightClickAt } from './canvas';
import { selectors } from './selectors';

export const openGraphEditor = async (page: Page) => {
  await page.locator(selectors.editorTabGraph).click();
  await expect(page.locator(selectors.topologyEditor)).toBeVisible();
};

// 单层 root 画布语义：root 组不再渲染为可进入的节点；root scope 直接铺开神经元与信号。
// 保留原名称以最小化 spec 改动：这里只断言已处于 root scope 且神经元可见。
export const enterCoreGroup = async (page: Page) => {
  await expect(page.locator(selectors.topologyBreadcrumbRoot)).toBeVisible();
  await expect(page.locator(selectors.nodeNeuronOne)).toBeVisible();
  await expect(page.locator(selectors.nodeNeuronTwo)).toBeVisible();
};

export const closeTopologyDetailModal = async (page: Page) => {
  await page.keyboard.press('Escape');
  await expect(page.locator(selectors.topologyDetailPanel)).toHaveCount(0);
};

// 单击重试可能演变成双击并打开详情弹窗；点击节点前先关掉残留弹窗。
export const closeModalIfOpen = async (page: Page) => {
  const modal = page.locator(selectors.topologyDetailPanel);
  if (await modal.count()) {
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  }
};

// SVG 连线的 bbox 中心不一定落在线段上；连线的 g 元素自带 dblclick 处理器，
// 直接对该元素派发 dblclick 事件并按需重试（瞬时重渲染可能把双击拆散）。
export const openLinkDetailByDoubleClick = async (page: Page, selector: string) => {
  const modal = page.locator(selectors.topologyDetailPanel);
  const link = page.locator(selector).first();
  for (let attempt = 0; attempt < 4 && (await modal.count()) === 0; attempt += 1) {
    await link.dispatchEvent('dblclick');
    await page.waitForTimeout(150);
  }
  await expect(modal).toBeVisible();
};

export const getDetailModal = (page: Page) => page.locator(selectors.topologyDetailPanel);

export const getDetailField = (page: Page, selector: string) => getDetailModal(page).locator(selector).first();

export const openCanvasContextMenu = async (page: Page) => {
  const canvasBox = await getLocatorBox(page, selectors.topologyCanvas);
  await rightClickAt(page, {
    x: canvasBox.x + canvasBox.width - 100,
    y: canvasBox.y + 120,
  });
  await expect(page.locator(selectors.topologyContextMenu)).toBeVisible();
};

export const createNeuronThreeViaContextMenu = async (page: Page) => {
  await openCanvasContextMenu(page);
  await page.locator(selectors.topologyContextNewNeuron).click();
  await expect(page.locator(selectors.topologyContextMenu)).toHaveCount(0);
  await expect(page.locator('[data-testid="topology-node-neuron-3"]')).toBeVisible();
};
