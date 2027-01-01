import {
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveMeshLayer,
  saveMeshSheet,
  setFoundation,
  type Command,
} from '@ed/core';
import { addWalls } from '@ed/geometry';
import { saveEdc } from '@ed/io';
import { expect, test } from '@playwright/test';

const shot = process.env['SHOT'];

test('obrys desky: volné konce, tažení strany a tažení dílu sítě myší', async ({ page }) => {
  const ids = createSeededIdGenerator(6);
  let p = createProject({ name: 'Obrys' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  run(
    addWalls({
      floorId: p.floorOrder[0]!,
      points: [
        { x: 0, y: 0 },
        { x: 10_000, y: 0 },
        { x: 10_000, y: 8000 },
        { x: 0, y: 8000 },
      ],
      closed: false,
      ...{ thicknessMm: 300, heightMm: 2700, type: 'exterior' },
    }),
  );
  run(
    setFoundation({
      slab: { thicknessMm: 200, overhangMm: 0, concrete: '', mesh: 'KARI', meshLayers: 1 },
    }),
  );
  run(saveMeshSheet({ name: 'Síť', lengthMm: 3000, widthMm: 2000, pitchLMm: 150, pitchWMm: 150 }));
  run(
    saveMeshLayer({
      ...{ name: 'Spodní', sheetId: p.foundation!.sheets[0]!.id, edgeCoverMm: 0 },
      overlap: { unit: 'mesh', rule: 'edges', l: 2, w: 2 },
      pieces: [0, 3100].map((u, i) => ({
        ...{ sheet: i + 1, stock: null, sx: 0, sy: 0, l: 3000, w: 2000 },
        ...{ u, v: 0, rotated: false },
      })),
    }),
  );
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles({
    name: 'obrys.edc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(saveEdc(p, { assets: {} })),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Obrys');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByTestId('foundation-page');
  await base.getByTestId('level-slab').click();
  await expect(base.getByTestId('base-free-end')).toHaveCount(2);
  await expect(base.getByTestId('slab-gaps')).toContainText('8 m');
  if (shot) await page.screenshot({ path: `${shot}-gaps.png` });
  await base.getByTestId('slab-close').click();
  await expect(base.getByTestId('base-free-end')).toHaveCount(0);
  await expect(base.getByTestId('slab-diagonals')).toContainText('13,228 m, 13,228 m');
  await expect(base.getByTestId('base-side-hit')).toHaveCount(4);

  const centre = async (id: string, n: number) => {
    const box = (await base.getByTestId(id).nth(n).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const drag = async (from: { x: number; y: number }, dx: number, dy: number) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx / 2, from.y + dy / 2);
    await page.mouse.move(from.x + dx, from.y + dy);
  };
  // první stisk stranu vybere, vybranou jde táhnout
  const sides = base.getByTestId('base-side-hit');
  const right = await sides.evaluateAll((list) =>
    list.reduce((best, el, i) => {
      const x = (el: Element) => el.getBoundingClientRect().left;
      return x(el) > x(list[best]!) ? i : best;
    }, 0),
  );
  const at = await centre('base-side-hit', right);
  await page.mouse.click(at.x, at.y + 60);
  await drag({ x: at.x, y: at.y + 60 }, 30, 0);
  await expect(base.getByTestId('base-side-ghost')).toContainText('mm');
  if (shot) await page.screenshot({ path: `${shot}-side.png` });
  await page.mouse.up();
  await expect(base.getByTestId('slab-diagonals')).not.toContainText('13,228');
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(base.getByTestId('slab-diagonals')).toContainText('13,228 m, 13,228 m');

  // vybraný díl sítě se při tažení přichytí k přesahu dvou ok
  await base.getByTestId('base-mesh').click();
  await expect(base.getByTestId('mesh-piece')).toHaveCount(2);
  const piece = base.getByTestId('mesh-piece').nth(1);
  const mid = await centre('mesh-piece', 1);
  const grab = { x: mid.x + 30, y: mid.y + 20 };
  await page.mouse.click(grab.x, grab.y);
  const width = (await piece.boundingBox())!.width;
  await drag(grab, (-width / 3000) * 400, 0);
  await page.mouse.up();
  await expect(base.getByTestId('mesh-lock')).toBeChecked();
  if (shot) await page.screenshot({ path: `${shot}-piece.png` });
  const xs = (n: number) =>
    base
      .getByTestId('mesh-piece')
      .nth(n)
      .evaluate((el) =>
        el
          .getAttribute('points')!
          .split(' ')
          .map((v) => Number(v.split(',')[0])),
      );
  expect(Math.max(...(await xs(0))) - Math.min(...(await xs(1)))).toBeCloseTo(300, 3);
});
