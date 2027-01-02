import {
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  groupEquipment,
} from '@ed/core';
import { addOpening, addRoom, addWalls, saveEquipment } from '@ed/geometry';
import { loadEdc, saveEdc, writeGlb } from '@ed/io';
import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';
import { clickMm, ribbonTab, screen } from './helpers';

const ctx = { ids: createSeededIdGenerator(11), actor: 'user' } as const;
/** Dva pokoje 4 × 4 m, v příčce dveře 800 otevírané do pravého. Vlevo stojí tři skříňky. */
function flat(): Project {
  let p = createProject({ name: 'Nábytek' }, ctx.ids);
  const run = (c: Parameters<typeof execute>[1]) => (p = execute(p, c, ctx).state);
  run(addFloor({ name: '1NP' }));
  const floorId = p.floorOrder[0]!;
  const wall = (...points: [number, number][]) =>
    run(
      addWalls({
        ...{ floorId, type: 'partition', thicknessMm: 100 },
        points: points.map(([x, y]) => ({ x, y })),
      }),
    );
  wall([0, 0], [8000, 0]);
  wall([8000, 0], [8000, 4000]);
  wall([8000, 4000], [0, 4000]);
  wall([0, 4000], [0, 0]);
  wall([4000, 0], [4000, 4000]);
  const middle = Object.values(p.walls).find(
    (w) => p.wallNodes[w.startNode]!.x === 4000 && p.wallNodes[w.endNode]!.x === 4000,
  )!;
  run(
    addOpening({
      ...{ wallId: middle.id, kind: 'door', offsetMm: 2000, widthMm: 800 },
      swing: { hinge: 'start', side: 'left' },
    }),
  );
  for (const [x, name] of [
    [2000, 'Ložnice'],
    [6000, 'Kuchyň'],
  ] as const)
    run(addRoom({ floorId, name, boundary: { kind: 'auto', seed: { x, y: 2000 } } }));
  const cabinet = (x: number, y: number) =>
    run(
      saveEquipment({
        ...{ floorId, kind: 'cabinet', x, y, widthMm: 600, heightMm: 600, elevationMm: 850 },
      }),
    );
  for (const i of [0, 1, 2]) cabinet(60 + i * 600, 60);
  run(groupEquipment({ ids: Object.keys(p.equipment) as Id[], group: true }));
  return p;
}
async function open(page: Page, file: Uint8Array) {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles({
    name: 'Byt.edc',
    mimeType: 'application/zip',
    buffer: Buffer.from(file),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Nábytek');
}
async function download(page: Page): Promise<Buffer> {
  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const bytes = readFileSync((await (await saved).path())!);
  await ribbonTab(page, 'Půdorys');
  return bytes;
}
/** Kvádr 1 × 0,9 × 0,5 m v metrech s odkazem na cizí texturu. */
function chair(widthM: number): Buffer {
  const v = [0, 1].flatMap((z) =>
    [0, 1].flatMap((y) => [0, 1].map((x) => [x * widthM, y * 0.9, z * 0.5])),
  );
  const quads = [...[0, 2, 3, 1, 4, 5, 7, 6, 0, 1, 5, 4], ...[2, 6, 7, 3, 0, 4, 6, 2, 1, 3, 7, 5]];
  const glb = writeGlb({
    images: [],
    parts: [
      {
        name: 'sedák',
        material: {
          ...{ name: 'dřevo', roughness: 0.6, metalness: 0, doubleSided: true, blend: false },
          ...{ color: [0.7, 0.3, 0.2, 1], emissive: [0, 0, 0], texture: null, normal: null },
        },
        uvs: null,
        positions: Float32Array.from(v.flat()),
        normals: Float32Array.from(v.flatMap(() => [0, 1, 0])),
        indices: Uint32Array.from(
          [0, 4, 8, 12, 16, 20].flatMap((i) => [0, 1, 2, 0, 2, 3].map((k) => quads[i + k]!)),
        ),
      },
    ],
  });
  const d = new DataView(glb.buffer);
  const n = d.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + n)));
  json.images = [{ uri: 'https://example.com/latka.png' }];
  json.textures = [{ source: 0 }];
  json.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 };
  const text = Buffer.from(JSON.stringify(json));
  const pad = Buffer.alloc((4 - (text.length % 4)) % 4, 0x20);
  const rest = Buffer.from(glb.subarray(20 + n));
  const head = Buffer.alloc(20);
  head.write('glTF');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + text.length + pad.length + rest.length, 8);
  head.writeUInt32LE(text.length + pad.length, 12);
  head.write('JSON', 16);
  return Buffer.concat([head, text, pad, rest]);
}
async function library(page: Page) {
  await ribbonTab(page, 'Půdorys');
  const back = page.getByRole('button', { name: /Zpět do katalogu/ });
  const tool = page.getByRole('button', { name: 'Vybavení', exact: true });
  await expect(tool).toBeVisible();
  // druhý klik na nástroj by ho zase vypnul
  if (!(await back.or(page.getByTestId('models')).isVisible())) await tool.click();
  await expect(back.or(page.getByTestId('models'))).toBeVisible();
  if (await back.isVisible()) await back.click();
  const box = page.getByTestId('models');
  if (!(await box.evaluate((e) => (e as HTMLDetailsElement).open)))
    await box.locator('summary').first().click();
}

test('vlastní 3D model: metr je 1 000 mm, cizí textura bez sítě, čistý profil i výměna', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const outside: string[] = [];
  page.on('request', (r) => r.url().includes('example.com') && outside.push(r.url()));
  await open(page, saveEdc(flat()));
  await library(page);
  await page.getByTestId('model-file').setInputFiles({
    ...{ name: 'zidle.glb', mimeType: 'model/gltf-binary', buffer: chair(1) },
  });
  await expect(page.getByTestId('model-size')).toContainText('1 000 × 500 × 900');
  await expect(page.getByTestId('model-missing')).toContainText('latka.png');
  await page.getByTestId('model-name').fill('Židle');
  await page.getByTestId('model-licence').fill('CC0-1.0');
  await page.getByTestId('model-source').fill('vlastní');
  await page.getByTestId('model-shareable').check();
  await page.getByTestId('model-save').click();
  await page.getByTestId('model-place').click();
  await clickMm(page, 6000, 3000);
  await library(page);
  await page.getByTestId('model-place').click();
  await clickMm(page, 6000, 1000);
  await library(page);
  await expect(page.getByTestId('model-row')).toContainText('2 kusy');
  expect(outside).toEqual([]);

  const bytes = await download(page);
  const saved = loadEdc(bytes);
  const chairs = Object.values(saved.project.equipment).filter((e) => e.modelId);
  expect(chairs.map((e) => [e.widthMm, e.heightMm, e.elevationMm])).toEqual([
    [1000, 500, 900],
    [1000, 500, 900],
  ]);
  expect(Object.keys(saved.assets).filter((x) => x.startsWith('models/'))).toHaveLength(1);

  // čistý profil: rozměry i geometrie přijdou ze souboru
  const clean = await browser.newContext();
  const other = await clean.newPage();
  await open(other, bytes);
  await library(other);
  await expect(other.getByTestId('model-row')).toContainText('1 000 × 500 × 900');
  await other.getByRole('button', { name: '3D', exact: true }).click();
  await other.getByTestId('space-view-visual').click();
  await expect(other.getByTestId('visual-viewport')).toHaveAttribute('data-backend', 'webgl', {
    timeout: 20_000,
  });
  await expect(other.getByTestId('visual-missing-models')).toHaveCount(0);
  await expect(other.getByTestId('visual-stats')).toBeAttached();
  const box = (await other.getByTestId('visual-viewport').boundingBox())!;
  await other.mouse.move(box.x + 300, box.y + 100);
  await other.mouse.down();
  await other.mouse.move(box.x + 300, box.y + 400, { steps: 5 });
  await other.mouse.up();
  await other.getByTestId('visual-viewport').screenshot({ path: '/tmp/shots/chairs.png' });
  await clean.close();

  // výměna ukáže dotčené kusy a jeden krok Zpět ji vrátí
  await library(page);
  await page.getByTestId('model-replace').setInputFiles({
    ...{ name: 'sirsi.glb', mimeType: 'model/gltf-binary', buffer: chair(1.2) },
  });
  await expect(page.getByTestId('model-affected')).toContainText('2 kusy');
  await expect(page.getByTestId('model-affected')).toContainText('Kuchyň');
  await page.getByTestId('model-save').click();
  await expect(page.getByTestId('model-row')).toContainText('1 200 × 500 × 900');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('model-row')).toContainText('1 000 × 500 × 900');
});

test('sestava tří skříněk se posune jedním krokem a dveře ukážou kolizi', async ({ page }) => {
  await open(page, saveEdc(flat()));
  await ribbonTab(page, 'Půdorys');
  // klik na jednu skříňku vybere celou sestavu
  await clickMm(page, 960, 360);
  await expect(page.getByTestId('equipment-count')).toContainText('3');
  await expect(page.getByTestId('equipment-issues')).not.toContainText('dveř');
  const cabinets = async () => {
    const p = loadEdc(await download(page)).project;
    return Object.values(p.equipment).map((e) => [e.id, e.x, e.y] as const);
  };
  const before = await cabinets();
  expect(before.map((r) => r[1])).toEqual([60, 660, 1260]);
  await clickMm(page, 960, 360);
  await expect(page.getByTestId('equipment-count')).toContainText('3');
  // do dráhy dveří ve vedlejším pokoji
  const from = await screen(page, 960, 360);
  const to = await screen(page, 5300, 1900);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId('equipment-issues')).toContainText('dveř');
  await page.screenshot({ path: '/tmp/shots/cabinets.png' });
  const after = await cabinets();
  expect(after.map((r) => r[0])).toEqual(before.map((r) => r[0]));
  const dx = after[0]![1] - before[0]![1];
  expect(dx).toBeGreaterThan(3500);
  expect(after.map((r, i) => r[1] - before[i]![1])).toEqual([dx, dx, dx]);
  // jeden krok Zpět vrátí celou sestavu a kolize zmizí
  await page.keyboard.press('Control+z');
  await clickMm(page, 960, 360);
  await expect(page.getByTestId('equipment-issues')).not.toContainText('dveř');
  expect(await cabinets()).toEqual(before);
});
