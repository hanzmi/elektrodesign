import {
  type Command,
  type Id,
  addFloor,
  assignSurface,
  createProject,
  createSeededIdGenerator,
  execute,
  saveVisualMaterial,
  setMaterialPrice,
} from '@ed/core';
import { addOpening, addWalls, finishQuantities } from '@ed/geometry';
import { beforeEach, describe, expect, it } from 'vitest';
import { lineCost } from './cost';
import { finishLines } from './project-bom';
import { purchaseDiff } from './purchase-diff';

let p: ReturnType<typeof createProject>;
let ids: ReturnType<typeof createSeededIdGenerator>;
let wallId: Id;
const on = (q: typeof p, c: Command) => execute(q, c, { ids, actor: 'user' }).state;
const run = (c: Command) => (p = on(p, c));
const materials = () => finishLines(p).filter((l) => l.spec.group === 'finish');

/** Volně stojící stěna 5 × 3 m s otvorem 1,8 m². */
beforeEach(() => {
  ids = createSeededIdGenerator(3);
  p = createProject({ name: 'x' }, ids);
  run(addFloor({ name: '1.NP', elevationMm: 0, clearHeightMm: 3000 }));
  run(
    addWalls({
      ...{ floorId: p.floorOrder[0]!, closed: false, type: 'exterior' },
      ...{ thicknessMm: 300, heightMm: 3000 },
      points: [
        { x: 0, y: 0 },
        { x: 5000, y: 0 },
      ],
    }),
  );
  wallId = Object.keys(p.walls)[0] as Id;
  run(
    addOpening({
      ...{ wallId, kind: 'window', offsetMm: 2500 },
      ...{ widthMm: 1500, heightMm: 1200, sillMm: 900 },
    }),
  );
});
const face = () => ({ kind: 'face', wallId, side: 'left' }) as const;
const product = (name: string) => assignSurface({ target: face(), product: name });
const price = (name: string, czk: number) =>
  run(setMaterialPrice({ key: 'finish:' + JSON.stringify(['facade', name]), price: czk }));

describe('cena povrchu líce', () => {
  it('13,2 m² po 200 Kč/m² bez rezerv je 2 640 Kč', () => {
    run(product('Omítka A'));
    price('Omítka A', 200);
    const [line, ...rest] = materials();
    expect(rest).toEqual([]);
    expect(lineCost(p, line!)).toMatchObject({
      qty: expect.closeTo(13.2, 9),
      buyQty: expect.closeTo(13.2, 9),
      costCents: 264_000,
    });
  });

  it('jiná barva stejného výrobku nepřidá řádek ani rozdíl nákupu', () => {
    run(product('Omítka A'));
    price('Omítka A', 200);
    const before = p;
    run(
      saveVisualMaterial({
        id: 'm',
        name: 'Písková',
        color: '#d9c39a',
        roughness: 1,
        metalness: 0,
      }),
    );
    run(assignSurface({ target: face(), materialId: 'm' }));
    expect(materials()).toHaveLength(1);
    expect(purchaseDiff(before, p)).toEqual([]);
    expect(p.visual!.surfaces).toEqual([{ target: face(), product: 'Omítka A', materialId: 'm' }]);
  });

  it('záměna výrobku ukáže rozdíl před uložením a neznámou cenu nechá neznámou', () => {
    run(product('Omítka A'));
    price('Omítka A', 200);
    price('Omítka B', 250);
    const draft = purchaseDiff(p, on(p, product('Omítka B')));
    expect(
      draft.filter((d) => d.line.spec.group === 'finish').map((d) => d.costDeltaCents),
    ).toEqual([-264_000, 330_000]);
    // návrh projekt nezměnil
    expect(finishQuantities(p).quantities.map((q) => q.name)).toEqual(['Omítka A']);
    const unknown = purchaseDiff(p, on(p, product('Omítka C')));
    expect(
      unknown.find((d) => d.after && d.line.spec.group === 'finish')!.costDeltaCents,
    ).toBeNull();
  });

  it('výrobek pro celou fasádu platí i pro druhý líc, zadaný líc má přednost', () => {
    run(product('Omítka A'));
    run(assignSurface({ target: { kind: 'type', type: 'facade' }, product: 'Omítka B' }));
    expect(
      finishQuantities(p).quantities.map((q) => [q.name, Math.round(q.qty * 1000) / 1000]),
    ).toEqual([
      ['Omítka A', 13.2],
      ['Omítka B', 13.2],
    ]);
  });
});
