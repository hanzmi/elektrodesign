import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, pickItem, selectMode } from './helpers';

test('3D pohled rozvaděče: přístroje, dvířka, řez a společný výběr s čelním pohledem', async ({
  page,
}) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
      [4000, 3000],
      [0, 3000],
    ],
    true,
  );
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await selectMode(page);
  await clickMm(page, 3200, 50);
  await page.getByTestId('panel-add-rcd').click();
  await page.getByTestId('panel-add-breaker').click();
  await page.getByTestId('panel-add-breaker').click();
  await page.getByTestId('panel-open-view').click();
  await page.getByTestId('panel-layout').click();

  await page.getByTestId('panel-sub-3d').click();
  const canvas = page.getByTestId('panel3d-canvas');
  await expect(canvas).toHaveAttribute('data-ready', 'true', { timeout: 15000 });
  await expect(canvas).toHaveAttribute('data-devices', '3');
  await expect(canvas.locator('canvas')).toBeVisible();
  // vodiče a svorky podle zapojení z čelního pohledu; přepínač je skryje
  await expect(canvas).not.toHaveAttribute('data-wires', '0');
  await expect(canvas).not.toHaveAttribute('data-terminals', '0');
  // N a PE na přípojnicích, žíly v barvách jako v čelním pohledu
  await expect(canvas).toHaveAttribute('data-cores', /N/);
  await expect(canvas).toHaveAttribute('data-cores', /PE/);
  const wireCount = await canvas.getAttribute('data-wires');
  await page.getByTestId('panel3d-wires').uncheck();
  await expect(canvas).toHaveAttribute('data-wires', '0');
  await expect(canvas).toHaveAttribute('data-terminals', '0');
  await page.getByTestId('panel3d-wires').check();
  await expect(canvas).toHaveAttribute('data-wires', wireCount!);
  const list = page.getByTestId('panel3d-device');
  await expect(list).toHaveCount(3);

  // klik do plátna na čelo FA02 vybere přístroj (společný výběr se seznamem)
  const fa02 = page.locator('[data-testid="panel3d-device"][data-label="FA02"]');
  await expect
    .poll(async () => Object.keys(JSON.parse((await canvas.getAttribute('data-hit')) ?? '{}')))
    .toHaveLength(3);
  const hits = JSON.parse((await canvas.getAttribute('data-hit'))!) as Record<
    string,
    [number, number]
  >;
  const box = (await canvas.boundingBox())!;
  const ids = Object.keys(hits);
  // pořadí scény = pořadí na liště: FI01, FA01, FA02
  const [x, y] = hits[ids[2]!]!;
  await page.mouse.click(box.x + x, box.y + y);
  await expect(fa02).toHaveAttribute('aria-pressed', 'true');

  // přípojnice: zvýrazní své vodiče a zruší výběr přístroje, druhý klik ji vypne
  const barN = page.locator('[data-testid="panel3d-bar"][data-label="N"]');
  await barN.click();
  await expect(barN).toHaveAttribute('aria-pressed', 'true');
  await expect(fa02).toHaveAttribute('aria-pressed', 'false');
  await expect(canvas).not.toHaveAttribute('data-highlighted', '0');
  await barN.click();
  await expect(canvas).toHaveAttribute('data-highlighted', '0');
  await barN.click();
  await fa02.click();
  await expect(barN).toHaveAttribute('aria-pressed', 'false');

  // výběr ze seznamu a přepnutí do čelního pohledu – vybraný zůstane
  await page.locator('[data-testid="panel3d-device"][data-label="FI01"]').click();
  await page.getByTestId('panel-sub-front').click();
  await expect(page.getByTestId('panel-view-device')).toContainText('FI01');

  // změna v 2D se projeví v 3D: další jistič
  await page.getByTestId('ribbon-panel-add-breaker').click();
  await page.getByTestId('panel-layout').click();
  await page.getByTestId('panel-sub-3d').click();
  await expect(canvas).toHaveAttribute('data-devices', '4');

  // dvířka a řez
  await page.getByTestId('panel3d-door').uncheck();
  await expect(canvas).toHaveAttribute('data-door', 'closed');
  await page.getByTestId('panel3d-section').fill('40');
  await expect(canvas).toHaveAttribute('data-section', '0.40');
  await page.getByTestId('panel3d-reset').click();
  await expect(canvas).toHaveAttribute('data-ready', 'true');

  // GLB rozvaděče (M8d)
  const [glb] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('panel3d-export-glb').click(),
  ]);
  expect(glb.suggestedFilename()).toMatch(/^Rozvaděč .+ 3D\.glb$/);
  const bytes = readFileSync((await glb.path())!);
  expect(bytes.subarray(0, 4).toString('latin1')).toBe('glTF');
  expect(bytes.length).toBeGreaterThan(2000);
});
