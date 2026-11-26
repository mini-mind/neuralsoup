import { expect, test } from '@playwright/test';
import { selectors } from './support/selectors';

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
});



test('launcher: first visit in e2e mode seeds a default project and enters the workspace', async ({ page }) => {
  await expect(page.locator(selectors.appShell)).toBeVisible();
  await expect(page.locator('[data-testid="project-exit-to-launcher"]')).toBeVisible();
});

test('launcher: exit shows the project list and creating an E/I cluster project opens it', async ({ page }) => {
  await expect(page.locator(selectors.appShell)).toBeVisible();

  await page.locator('[data-testid="project-exit-to-launcher"]').click();
  await expect(page.locator(selectors.projectLauncher)).toBeVisible();
  await expect(page.locator('[data-testid="project-launcher-list"] .project-launcher-card')).toHaveCount(1);

  await page.locator('[data-testid="project-name-input"]').fill('E/I 簇实验');
  await page.locator('[data-testid="project-agent-template-select"]').selectOption('e-i-cluster');
  await page.locator('[data-testid="project-create-submit"]').click();

  await expect(page.locator(selectors.appShell)).toBeVisible();

  // E/I 模板：8 个 E 神经元 + 4 个 I 神经元（种子神经元被移除）
  await expect
    .poll(async () =>
      page.locator('[data-testid="graph-ir-installed-neuron-count"]').textContent()
    )
    .toBe('12');
});

test('launcher: reopen project restores the workspace and its brain after reload', async ({ page }) => {
  await expect(page.locator(selectors.appShell)).toBeVisible();

  // 用例内创建第二个项目（每个用例都是全新浏览器上下文，不共享 localStorage）
  await page.locator('[data-testid="project-exit-to-launcher"]').click();
  await expect(page.locator(selectors.projectLauncher)).toBeVisible();
  await page.locator('[data-testid="project-name-input"]').fill('E/I 簇实验');
  await page.locator('[data-testid="project-agent-template-select"]').selectOption('e-i-cluster');
  await page.locator('[data-testid="project-create-submit"]').click();
  await expect(page.locator(selectors.appShell)).toBeVisible();
  await expect
    .poll(async () =>
      page.locator('[data-testid="graph-ir-installed-neuron-count"]').textContent()
    )
    .toBe('12');

  // 刷新后回到上次项目（不经过启动器）
  await page.reload();
  await expect(page.locator(selectors.appShell)).toBeVisible();
  await expect
    .poll(async () =>
      page.locator('[data-testid="graph-ir-installed-neuron-count"]').textContent()
    )
    .toBe('12');

  // 退出再手动打开 E/I 项目（卡片按更新时间倒序，按名称定位避免次序假设）
  await page.locator('[data-testid="project-exit-to-launcher"]').click();
  await expect(page.locator(selectors.projectLauncher)).toBeVisible();
  const cards = page.locator('[data-testid="project-launcher-list"] .project-launcher-card');
  await expect(cards).toHaveCount(2);

  await cards.filter({ hasText: 'E/I 簇实验' }).locator('[data-testid^="project-open-"]').click();
  await expect(page.locator(selectors.appShell)).toBeVisible();
  await expect
    .poll(async () =>
      page.locator('[data-testid="graph-ir-installed-neuron-count"]').textContent()
    )
    .toBe('12');
});

test('launcher: deleting all projects returns to the empty launcher state', async ({ page }) => {
  await expect(page.locator(selectors.appShell)).toBeVisible();

  await page.locator('[data-testid="project-exit-to-launcher"]').click();
  await expect(page.locator(selectors.projectLauncher)).toBeVisible();

  const deleteButtons = page.locator('[data-testid^="project-delete-"]');
  const count = await deleteButtons.count();
  for (let index = 0; index < count; index += 1) {
    await deleteButtons.first().click();
  }

  await expect(page.locator('[data-testid="project-launcher-list"] .project-launcher-card')).toHaveCount(0);
  await expect(page.locator('.project-launcher-empty')).toBeVisible();

  // 空状态可再次新建项目
  await page.locator('[data-testid="project-name-input"]').fill('重启实验');
  await page.locator('[data-testid="project-create-submit"]').click();
  await expect(page.locator(selectors.appShell)).toBeVisible();
});
