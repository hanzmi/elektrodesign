import { readFileSync } from 'node:fs';
import { type Command, type Id, type Project, createSeededIdGenerator, execute } from '@ed/core';
import { addRoom, addRoutePath, placeDevice, updateDevice } from '@ed/geometry';
import { loadEdc, saveEdc } from '@ed/io';
import { type Page, expect, test } from '@playwright/test';
import { openView } from './helpers';

test.setTimeout(90_000);
const open = async (page: Page, p: Project) => {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles({
    ...{ name: 'Dum.edc', mimeType: 'application/zip' },
    buffer: Buffer.from(saveEdc(p)),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue(p.name);
};
const visual = async (page: Page) => {
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.getByTestId('space-view-visual').click();
  const view = page.getByTestId('visual-viewport');
  await expect(view).toHaveAttribute('data-backend', 'webgl', { timeout: 20_000 });
  return view;
};
/** Syntetický dům z fixtures/twin: pokoj se dvěma pásky, kanalizace a voda pod podlahou. */
function house() {
  const ids = createSeededIdGenerator(7);
  let p = loadEdc(readFileSync('../../fixtures/twin/house.edc')).project;
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  const floorId = p.floorOrder[0]!;
  run(addRoom({ floorId, boundary: { kind: 'auto', seed: { x: -1000, y: 4000 } } }));
  for (const y of [1500, 3000]) {
    const id = ids.next();
    run(
      placeDevice({
        ...{ id, floorId, catalogCode: 'GEN-LED24-CCT', mounting: 'ceiling', heightMm: null },
        placement: { kind: 'free', x: -3000, y, rotationDeg: 0 },
      }),
    );
    run(
      updateDevice({
        id,
        light: { watts: 8, lumens: 800, beamDeg: 120, warmShare: 0.5, warmK: 2700, coolK: 6500 },
        led: { lengthM: 2.5, wattsPerM: 8, colorWattsPerM: [4, 4] },
      }),
    );
  }
  for (const [zMm, discipline] of [
    [-400, 'waste'],
    [-700, 'water'],
  ] as const)
    run(
      addRoutePath({
        ...{ floorId, laying: 'floorConduit', zMm },
        points: [
          { x: -3000, y: 1000, zMm },
          { x: 0, y: 1000, zMm },
          { x: 0, y: 5000, zMm },
        ],
        pipe: { discipline, diameterMm: 110, ...(discipline === 'water' && { medium: 'cold' }) },
      }),
    );
  return p;
}
const walker = async (page: Page) =>
  JSON.parse((await page.getByTestId('walk-state').getAttribute('data-walker'))!) as {
    x: number;
    y: number;
    feetMm: number;
    yawDeg: number;
  };

test('světlo: 40 W a 4 000 lm, polovina při 50 % a stejný jas v okně Osvětlení', async ({
  page,
}) => {
  await open(page, house());
  const undo = page.getByRole('button', { name: /^Zpět/ }).first();
  const view = await visual(page);
  await page.getByTestId('visual-open').check();
  await page.getByTestId('visual-lights').locator('summary').click();
  await page.getByTestId('visual-light-lamps').click();
  await expect(view).toHaveAttribute('data-light', 'lamps', { timeout: 30_000 });
  const sum = page.getByTestId('visual-light-sum');
  await expect(sum).toContainText('40 W · 4 000 lm');
  if (process.env['SHOTS']) await page.screenshot({ path: '/tmp/shots/lamps.png' });
  for (const s of await page.getByRole('slider', { name: /^Jas: / }).all()) await s.fill('50');
  await expect(sum).toContainText('20 W · 2 000 lm');
  await page.getByTestId('visual-light-lux').click();
  await expect(view).toHaveAttribute('data-light', 'lux');
  if (process.env['SHOTS']) await page.screenshot({ path: '/tmp/shots/lux.png' });
  await page.getByTestId('visual-light-detail').click();
  await expect(page.getByTestId('lux-preview')).toContainText('50 %');
  await expect(undo).toBeDisabled();
});

test('procházka: zavřené dveře drží, otevřené pustí, přerušení zastaví a půdorys zůstane', async ({
  page,
}) => {
  await open(page, house());
  const undo = page.getByRole('button', { name: /^Zpět/ }).first();
  await visual(page);
  await page.getByTestId('camera-walk').click();
  const start = await walker(page);
  await page.keyboard.down('w');
  await expect(page.getByTestId('walk-state')).toHaveAttribute('data-block', 'closed', {
    timeout: 20_000,
  });
  await page.keyboard.up('w');
  const shut = await walker(page);
  expect(shut.y).toBeLessThan(-50);
  expect(shut.y).toBeGreaterThan(start.y);
  if (process.env['SHOTS']) await page.screenshot({ path: '/tmp/shots/door.png' });
  await page.getByTestId('walk-door').click();
  const ahead = page.getByTestId('walk-forward');
  const box = (await ahead.boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await expect.poll(async () => (await walker(page)).y, { timeout: 30_000 }).toBeGreaterThan(900);
  // přepnutí aplikace zastaví i držené tlačítko
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(300);
  const stopped = await walker(page);
  await page.waitForTimeout(500);
  expect(await walker(page)).toEqual(stopped);
  await page.mouse.up();
  if (process.env['SHOTS']) await page.screenshot({ path: '/tmp/shots/inside.png' });
  await page.getByTestId('walk-plan').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(undo).toBeDisabled();
  await visual(page);
  const back = await walker(page);
  expect([back.x, back.y, back.yawDeg]).toEqual([stopped.x, stopped.y, stopped.yawDeg]);
});

test('skryté vrstvy: instalace, řez, izolace větve a skok na stejný úsek v půdorysu', async ({
  page,
}) => {
  const p = house();
  await open(page, p);
  const undo = page.getByRole('button', { name: /^Zpět/ }).first();
  const view = await visual(page);
  const panel = page.getByTestId('hidden-panel');
  await panel.locator('summary').click();
  await page.getByTestId('hidden-installations').click();
  const count = page.getByTestId('hidden-count');
  await expect(count).toContainText('Zobrazené díly: 5');
  await page.getByTestId('hidden-layer-water').uncheck();
  await expect(count).toContainText('Zobrazené díly: 3');
  await page.getByTestId('hidden-section').check();
  await page.getByLabel('Výška řezu nad ±0').fill('500');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  if (process.env['SHOTS']) await view.screenshot({ path: '/tmp/shots/hidden.png' });
  // trubka je v obrazu hnědá; najde se zkusmo v mřížce
  const box = (await view.boundingBox())!;
  const picked = page.getByTestId('hidden-picked');
  search: for (let y = 0.3; y < 0.85; y += 0.02)
    for (let x = 0.3; x < 0.7; x += 0.05) {
      await view.click({ position: { x: box.width * x, y: box.height * y } });
      if (await picked.count()) break search;
    }
  await expect(picked).toContainText('Kanalizace');
  await expect(picked).toContainText('2 spojených dílů');
  await page.getByTestId('hidden-isolate').click();
  const id = (await picked.getAttribute('data-source'))! as Id;
  expect(p.routes[p.routeEdges[id]!.routeId]!.discipline).toBe('waste');
  await page.getByTestId('hidden-plan').click();
  await expect(undo).toBeDisabled();
  await expect(page.getByTestId('editor')).toBeVisible();
});

test('KNX ve 3D: dva stisky rozsvítí a zhasnou, nic neodejde do sítě ani do projektu', async ({
  page,
}) => {
  const p = JSON.parse(readFileSync('../../fixtures/knx/house.project.json', 'utf8')) as Project;
  // první klávesa pokoje přepíná oba pásky CCT
  const link = Object.values(p.controlLinks).find((l) => l.binding)!;
  Object.assign(link, { function: 'switch', binding: { ...link.binding!, action: 'toggle' } });
  await open(page, p);
  await openView(page, 'knx');
  await page.getByTestId('knx-plan-open').click();
  await page.getByTestId('knx-plan-apply').click();
  await openView(page, 'plan');
  const undo = page.getByRole('button', { name: /^Zpět/ }).first();
  const before = await undo.getAttribute('aria-label');
  await visual(page);
  await page.getByText('Ovládání domu').click();
  await page.getByTestId('visual-markers').check();
  const sent: string[] = [];
  page.on('request', (r) => sent.push(r.url()));
  page.on('websocket', (w) => sent.push(w.url()));
  const log = page.getByTestId('knx-sim-log');
  const key = page.getByTestId('knx-sim-key').filter({ hasText: 'Přepnout' }).first();
  await key.click();
  await expect(log).toContainText(/→ \d+\/\d+\/\d+ .*→ .*svítí/);
  await key.click();
  await expect(log.locator('li').first()).toContainText('nesvítí');
  if (process.env['SHOTS']) await page.screenshot({ path: '/tmp/shots/knx.png', fullPage: true });
  await page.getByTestId('knx-sim-reset').click();
  await expect(log.locator('li')).toHaveCount(0);
  expect(sent).toEqual([]);
  expect(await undo.getAttribute('aria-label')).toBe(before);
});
