import { expect, test } from '@playwright/test';
import { newProject } from './helpers';

// Playwright běží proti produkčnímu sestavení (Vite preview).
const panelChunk = /\/assets\/PanelView-[^/]+\.js$/;

test('vedlejší pohledy se načtou až po otevření a půdorys zůstane dostupný', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await newProject(page);
  expect(
    requests.some((url) => /\/assets\/(PanelView|KnxView|CablesView|Topology)-/.test(url)),
  ).toBe(false);

  let release!: () => void;
  const paused = new Promise<void>((resolve) => (release = resolve));
  await page.route(panelChunk, async (route) => {
    await paused;
    await route.continue();
  });
  const request = page.waitForRequest(panelChunk);
  try {
    await page.getByTestId('view-panel').click();
    await request;
    await expect(page.getByText('Načítám pohled…', { exact: true })).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByTestId('panel-view')).toBeVisible();
  const views = [
    ['topology', 'topology'],
    ['knx', 'knx-view'],
    ['cables', 'cables-view'],
    ['plan', 'plan-stats'],
  ] as const;
  for (const [view, content] of views) {
    await page.getByTestId(`view-${view}`).click();
    await expect(page.getByTestId(content)).toBeVisible();
  }
});

test('chyba načtení jednoho pohledu neodpojí editor ani nesmaže změny', async ({ page }) => {
  await page.route(panelChunk, (route) => route.abort());
  await newProject(page);
  const projectName = page.getByRole('textbox', { name: 'Název projektu' });
  await projectName.fill('Neuložený projekt');
  await projectName.press('Tab');
  await page.getByTestId('view-panel').click();
  await expect(page.getByRole('alert')).toContainText('Pohled se nepodařilo zobrazit.');
  await page.getByRole('button', { name: 'Zpět na půdorys' }).click();
  await expect(page.getByTestId('plan-stats')).toBeVisible();
  await expect(projectName).toHaveValue('Neuložený projekt');
  await page.getByTestId('view-cables').click();
  await expect(page.getByTestId('cables-view')).toBeVisible();
});
