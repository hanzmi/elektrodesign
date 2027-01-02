import { readFileSync, writeFileSync } from 'node:fs';
import {
  type Command,
  type Id,
  createSeededIdGenerator,
  execute,
  saveVisualMaterial,
  setRoomFinish,
} from '@ed/core';
import { addRoom } from '@ed/geometry';
import { loadEdc, saveEdc } from '@ed/io';
import { type Page, expect, test } from '@playwright/test';

/** Smyšlený dvoupodlažní dům z fixtures/twin s místností v přízemí a cenami. */
async function openHouse(page: Page, ...extra: Command[]) {
  const ids = createSeededIdGenerator(7);
  let p = loadEdc(readFileSync('../../fixtures/twin/house.edc')).project;
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  const floorId = p.floorOrder[0]!;
  run(addRoom({ floorId, boundary: { kind: 'auto', seed: { x: -1000, y: 4000 } } }));
  run(
    setRoomFinish({
      ids: Object.keys(p.rooms) as Id[],
      finish: { floor: 'Dub', wallPaint: 'Malba' },
    }),
  );
  extra.forEach(run);
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles({
    name: 'Dum.edc',
    mimeType: 'application/zip',
    buffer: Buffer.from(saveEdc(p)),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A1');
  return p;
}
async function openVisual(page: Page) {
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.getByTestId('space-view-visual').click();
  const view = page.getByTestId('visual-viewport');
  await expect(view).toHaveAttribute('data-backend', 'webgl', { timeout: 20_000 });
  await expect(page.getByTestId('visual-stats')).toBeAttached();
  return view;
}
const stats = async (page: Page) =>
  JSON.parse((await page.getByTestId('visual-stats').getAttribute('data-stats'))!) as {
    geometries: number;
    textures: number;
    triangles: number;
  };
/** PNG 2 × 2 px, syntetický vzorek. */
const PATTERN = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVR4nGMISCg4sGEBAxADWQAsrgZhkmSqPQAAAABJRU5ErkJggg==',
  'base64',
);

test('materiál a výrobek: výběr kliknutím, rozdíl ceny, uložení a návrat k dědění', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openHouse(page);
  const view = await openVisual(page);
  const box = (await view.boundingBox())!;
  await view.click({ position: { x: box.width * 0.5, y: box.height * 0.68 } });
  const picked = page.getByTestId('visual-picked');
  await expect(picked).toContainText('Fasáda');
  await expect(picked).toContainText('bez otvorů a ostění');
  const undo = page.getByRole('button', { name: /^Zpět/ }).first();
  await page.getByTestId('visual-materials').click();
  await page.getByTestId('visual-new-material').click();
  await page.getByTestId('material-name').fill('Šedá omítka');
  await page.getByTestId('material-color').fill('#556677');
  await page.getByTestId('material-texture').setInputFiles({
    name: 'vzorek.png',
    mimeType: 'image/png',
    buffer: PATTERN,
  });
  await page.getByTestId('material-texture-source').fill('vlastní');
  await page.getByTestId('material-texture-licence').fill('CC0-1.0');
  await page.getByTestId('material-widthMm').fill('600');
  await page.getByTestId('material-save').click();
  await page.getByTestId('visual-material').selectOption({ label: 'Šedá omítka' });
  // jen barva: výkaz se nemění
  await expect(page.getByTestId('visual-impact')).toContainText('Množství ani cena se nezmění');
  await page.getByTestId('visual-product').fill('Silikátová omítka');
  await expect(page.getByTestId('visual-impact')).toContainText('Fasáda · Silikátová omítka');
  await expect(page.getByTestId('visual-impact')).toContainText('cena není zadaná');
  await page.getByTestId('visual-apply').click();
  await expect(picked).toContainText('Šedá omítka (zadáno pro líc)');
  await expect(undo).toBeEnabled();

  // po novém otevření bez sítě zůstane rozměr vzorku, vazba i obrázek
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A1');
  const again = await openVisual(page);
  await expect(page.getByTestId('visual-missing')).toHaveCount(0);
  await again.click({ position: { x: box.width * 0.5, y: box.height * 0.68 } });
  await expect(picked).toContainText('Šedá omítka (zadáno pro líc)');
  await expect(page.getByTestId('visual-product')).toHaveValue('Silikátová omítka');
  await page.getByTestId('visual-materials').click();
  await page.getByRole('button', { name: 'Šedá omítka', exact: true }).click();
  await expect(page.getByTestId('material-widthMm')).toHaveValue('600');
  await expect(page.getByTestId('material-texture-licence')).toHaveValue('CC0-1.0');

  await page.getByTestId('visual-material').selectOption('');
  await page.getByTestId('visual-apply').click();
  await expect(picked).toContainText('výchozí barva');
});

test('chybějící obrázek vzorku nahradí barva a hlášení', async ({ page }) => {
  await openHouse(
    page,
    saveVisualMaterial({
      ...{ id: 'm', name: 'Obklad', color: '#aa8866', roughness: 0.4, metalness: 0 },
      texture: {
        ...{
          assetId: `textures/${'a'.repeat(64)}.png`,
          name: 'dekor.png',
          source: '',
          licence: '',
        },
        ...{ widthMm: 300, heightMm: 600, rotationDeg: 90 },
      },
    }),
  );
  await openVisual(page);
  await expect(page.getByTestId('visual-missing')).toContainText('Obklad (dekor.png)');
});

test('přepínání pohledů nemnoží objekty, kamera zůstává a snímek má 1920 × 1080', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await openHouse(page);
  const view = await openVisual(page);
  const box = (await view.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  const first = await stats(page);
  const shot = await view.screenshot();
  for (let i = 0; i < 10; i++) {
    await page.getByTestId('space-view-3d').click();
    await expect(page.locator('.model-viewport canvas')).toBeVisible();
    await page.getByTestId('space-view-visual').click();
    await expect(view).toHaveAttribute('data-backend', 'webgl');
  }
  await expect.poll(async () => (await stats(page)).triangles).toBe(first.triangles);
  await page.waitForTimeout(600);
  const last = await stats(page);
  expect([last.geometries, last.textures]).toEqual([first.geometries, first.textures]);
  // stejná kamera dá po deseti přepnutích stejný obraz
  expect(Buffer.compare(shot, await view.screenshot())).toBe(0);

  await page.getByTestId('view-name').fill('Od ulice');
  await page.getByTestId('view-save').click();
  await expect(page.getByTestId('saved-view')).toContainText('Od ulice');
  const down = page.waitForEvent('download');
  await page.getByTestId('shot-save').click();
  const png = readFileSync(await (await down).path());
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1920, 1080]);
  if (process.env['SHOT']) writeFileSync(process.env['SHOT'] + '/snimek.png', png);
});

test('slunce: čas nemění historii, poloha a uložené porovnání dvou časů', async ({ page }) => {
  await openHouse(page);
  await openVisual(page);
  const undo = page.getByRole('button', { name: /^Zpět/ }).first();
  await expect(undo).toBeDisabled();
  await expect(page.getByTestId('sun-sample')).toContainText('poloha stavby');
  await page.getByTestId('sun-date').fill('2027-06-21');
  await page.getByTestId('sun-time').fill('12:00');
  await expect(page.getByTestId('sun-result')).toContainText('UTC+2');
  await page.getByTestId('sun-time').fill('23:30');
  await expect(page.getByTestId('sun-result')).toContainText('pod obzorem');
  await expect(undo).toBeDisabled();
  await page.getByTestId('sun-place').click();
  for (const [k, v] of [
    ['latitude', '50'],
    ['longitude', '14,5'],
    ['topAzimuthDeg', '0'],
  ]) {
    await page.getByTestId('sun-' + k).fill(v!);
    await page.getByTestId('sun-' + k).press('Enter');
  }
  await page.getByTestId('sun-timeZone').fill('Europe/Prague');
  await page.getByTestId('sun-timeZone').press('Tab');
  await expect(page.getByTestId('sun-sample')).toHaveCount(0);
  await page.getByTestId('sun-time').fill('12:00');
  await expect(page.getByTestId('sun-result')).toContainText('Azimut 149°, výška 60,7°');
  await page.getByTestId('sun-mark').click();
  await page.getByTestId('sun-time').fill('18:00');
  await page.getByTestId('sun-save-pair').click();
  const pair = page.getByTestId('sun-pair');
  await pair.getByRole('button', { name: '21. 6. 2027 12:00', exact: true }).click();
  await expect(page.getByTestId('sun-time')).toHaveValue('12:00');
});

test('ztráta grafického kontextu nechá projekt a půdorys, pohled jde obnovit', async ({ page }) => {
  await openHouse(page);
  const view = await openVisual(page);
  await view.locator('canvas').evaluate((c: HTMLCanvasElement) => {
    c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
  });
  await expect(view.getByRole('alert')).toContainText('Projekt se neztratil');
  await page.getByTestId('visual-restore').click();
  await expect(view.locator('canvas')).toBeVisible();
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A1');
});

test('WebGPU se bez podpory vrátí k WebGL s důvodem', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  await openHouse(page);
  const view = await openVisual(page);
  await page.getByTestId('visual-backend').selectOption('webgpu');
  await expect(page.getByTestId('visual-fallback')).toContainText('Pohled běží přes WebGL');
  await expect(view).toHaveAttribute('data-backend', 'webgl');
});
