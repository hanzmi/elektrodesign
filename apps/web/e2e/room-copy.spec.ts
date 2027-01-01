import { type Page, expect, test } from '@playwright/test';
import {
  History,
  type PanelDevice,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
} from '@ed/core';
import { addOpening, addRoom, addWalls, placeDevice } from '@ed/geometry';
import { saveEdc } from '@ed/io';
import { clickMm, newProject, selectMode } from './helpers';

/** Dva zrcadlové pokoje s dveřmi a okny; vlevo zásuvky na vlastním jističi a světlo na společném. */
function house(): Project {
  const ids = createSeededIdGenerator(21);
  const h = new History(createProject({ name: 'Pokoje' }, ids));
  const run = (c: Parameters<History['execute']>[0]) => h.execute(c, { ids, actor: 'user' });
  run(addFloor({ name: '1.NP', clearHeightMm: 2700 }));
  const floorId = h.state.floorOrder[0]!;
  const room = (x: number, name: string, door: number, window: number) => {
    const before = new Set(Object.keys(h.state.walls));
    run(
      addWalls({
        floorId,
        points: [
          { x, y: 0 },
          { x: x + 4000, y: 0 },
          { x: x + 4000, y: 3000 },
          { x, y: 3000 },
        ],
        closed: true,
        thicknessMm: 200,
      }),
    );
    const walls = Object.values(h.state.walls).filter((w) => !before.has(w.id));
    // stěny jdou po obvodu: horní zleva, dolní zprava
    run(addOpening({ wallId: walls[0]!.id, kind: 'window', offsetMm: window, widthMm: 1200 }));
    run(addOpening({ wallId: walls[2]!.id, kind: 'door', offsetMm: 4000 - door, widthMm: 800 }));
    run(addRoom({ floorId, boundary: { kind: 'auto', seed: { x: x + 2000, y: 1500 } }, name }));
    return walls;
  };
  const walls = room(0, 'Pokoj 1', 3300, 1500);
  room(6000, 'Pokoj 2', 700, 2500);
  const free = (catalogCode: string, x: number, y: number): Id => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode,
        placement: { kind: 'free', x, y, rotationDeg: 0 },
        mounting: 'ceiling',
        heightMm: 2700,
      }),
    );
    return id;
  };
  const sockets = [800, 2200].map((offsetMm): Id => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: 'GEN-ZAS-1',
        placement: { kind: 'wall', wallId: walls[3]!.id, offsetMm, side: 'right' },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  });
  // balíček electrical v Playwrightu načíst nejde (katalog v JSON), rozvaděč se skládá ručně
  const base = { origin: 'manual' as const, locked: false };
  const panelId = ids.next();
  const panels = {
    [panelId]: {
      ...base,
      id: panelId,
      deviceId: free('GEN-RZV', 12000, 500),
      label: 'RP',
      fedFrom: null,
      feedDeviceId: null,
      floorIds: null,
      enclosure: {
        rows: null,
        modulesPerRow: null,
        mounting: null,
        reservePct: null,
        manufacturer: null,
        type: null,
        dimensionsMm: null,
        ip: null,
        maxCurrentA: null,
        modulesExtra: null,
        reserveNotes: [],
      },
    },
  };
  const breaker = (label: string): PanelDevice => ({
    ...base,
    id: ids.next(),
    panelId,
    label,
    kind: 'breaker',
    characteristic: 'B',
    ratedCurrentA: 16,
    poles: 1,
    phases: null,
    residualMa: null,
    rcdType: null,
    rcdId: null,
    channelType: null,
    channels: null,
    supplyId: null,
    busCurrentMa: null,
    modules: null,
    slot: null,
    description: null,
    breakingKa: null,
    feederCable: null,
    note: null,
    confidence: null,
    reason: null,
    review: null,
  });
  const [fa1, fa2] = [breaker('FA1'), breaker('FA2')];
  const lights = [free('GEN-SV-STROP', 2000, 1500), free('GEN-SV-STROP', 12000, 2000)];
  const connections = Object.fromEntries(
    [...sockets.map((d) => [d, fa1.id] as const), ...lights.map((d) => [d, fa2.id] as const)].map(
      ([deviceId, panelDeviceId]) => {
        const id = ids.next();
        const to = { kind: 'panelDevice' as const, panelDeviceId, channel: 1 };
        return [id, { ...base, id, deviceId, to }];
      },
    ),
  );
  return { ...h.state, panels, panelDevices: { [fa1.id]: fa1, [fa2.id]: fa2 }, connections };
}

async function open(page: Page) {
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles({
    name: 'pokoje.edc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(saveEdc(house(), { assets: {} })),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Pokoje');
  await selectMode(page);
  await page.getByTestId('editor').focus();
  await page.keyboard.press('f');
}

test('kopie místnosti: náhled, obvody, vložení a jediné Zpět', async ({ page }) => {
  await open(page);
  const stats = page.getByTestId('plan-stats');
  await expect(stats).toContainText('Prvky: 5');
  await clickMm(page, 1200, 2300);
  const start = async () => {
    await page.getByTestId('room-copy').click();
    const dialog = page.getByTestId('room-copy-dialog');
    await expect(dialog.getByTestId('room-copy-confirm')).toBeDisabled();
    await dialog.getByTestId('room-copy-target').selectOption({ label: 'Pokoj 2' });
    return dialog;
  };
  let dialog = await start();
  await expect(dialog.getByTestId('room-copy-mirror')).toHaveAttribute('aria-pressed', 'true');
  const circuits = dialog.getByTestId('room-copy-circuits').locator('tbody tr');
  await expect(circuits).toHaveCount(2);
  await expect(circuits.nth(0).getByRole('combobox')).toHaveValue('new');
  await expect(circuits.nth(1)).toContainText('i v jiných místnostech');
  await expect(circuits.nth(1).getByRole('combobox')).toHaveValue('same');
  await dialog.getByTestId('room-copy-rotate').click();
  await expect(dialog.getByTestId('room-copy-notes')).toContainText('různé rozměry');
  for (let i = 0; i < 3; i++) await dialog.getByTestId('room-copy-rotate').click();
  await expect(dialog.getByTestId('room-copy-notes')).toHaveCount(0);
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] });
  await dialog.getByTestId('room-copy-confirm').click();
  await expect(dialog).toBeHidden();
  await expect(stats).toContainText('Prvky: 8');
  if (process.env['SHOT2']) await page.screenshot({ path: process.env['SHOT2'] });

  dialog = await start();
  await expect(dialog.getByTestId('room-copy-notes')).toContainText(
    '3 prvky se vynechají, stejné už na tom místě jsou.',
  );
  await expect(dialog.getByTestId('room-copy-confirm')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Control+z');
  await expect(stats).toContainText('Prvky: 5');
});
