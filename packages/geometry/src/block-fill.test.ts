import {
  type Command,
  type FormBlockType,
  type Project,
  addBlockWalls,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveBlockType,
  saveBlockWalls,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { blockFill } from './block-fill';
import { foundationOrders } from './foundation-orders';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const piece = {
  kind: 'normal' as const,
  code: '',
  lengthMm: 500,
  cavities: null,
  groovesL: null,
  fill: 15,
  perPallet: 30,
  stock: 0,
};
const LISTED = {
  method: 'lPerPiece' as const,
  perM2: null,
  note: 'katalog',
  cuts: [{ lengthMm: 250, fill: 7.5 }],
  byLength: false,
};
const type = () => p.foundation!.blockTypes[0]!;
const change = (c: Partial<FormBlockType>) => run(saveBlockType({ ...c, id: type().id }));
const wall = () => p.foundation!.blockWalls[0]!;

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  run(
    saveBlockType({
      name: 'T25',
      heightMm: 250,
      widthMm: 250,
      pieces: [piece],
      fill: LISTED,
      laying: { cuts: 'marked', cutAtMm: [250], minCutMm: null, kerfMm: 0, bondMm: 250 },
    }),
  );
  const at = { kind: 'own' as const, floorId: p.floorOrder[0]!, baseMm: -800 };
  run(
    addBlockWalls({
      typeId: type().id,
      rows: 2,
      concrete: 'C20/25',
      places: [{ ...at, a: { x: 0, y: 0 }, b: { x: 10_000, y: 0 } }],
    }),
  );
});

describe('výplň podle kusů', () => {
  it('39 kusů po 15 l a dva dořezy po 7,5 l dají 600 l a nákup 40 ks', () => {
    const f = blockFill(p);
    expect(f.total).toEqual({ litres: 600, pieces: 41, missing: 0 });
    expect(f.purchase[0]).toMatchObject({
      bought: 40,
      buy: 40,
      loose: { pallets: 1, pieces: 10 },
      whole: { pallets: 2, extra: 20 },
    });
    // sklad se odečte jen jednou, výplň nemění
    change({ pieces: [{ ...piece, stock: 12 }] });
    expect(blockFill(p).purchase[0]).toMatchObject({ bought: 40, buy: 28 });
    expect(blockFill(p).total.litres).toBe(600);
  });

  it('bez údaje pro dořezy je doloženo 585 l a dva díly chybí', () => {
    change({ fill: { ...LISTED, cuts: [] } });
    expect(blockFill(p).total).toEqual({ litres: 585, pieces: 41, missing: 2 });
    // neúplný objem není objem pro betonárnu
    expect(foundationOrders(p).parts).toEqual([
      expect.objectContaining({ key: 'blocks::C20/25', kind: 'blocks', volumeM3: null }),
    ]);
    // poměr délky platí, jen když ho výrobce dovolí
    change({ fill: { ...LISTED, cuts: [], byLength: true } });
    expect(blockFill(p).total).toEqual({ litres: 600, pieces: 41, missing: 0 });
  });

  it('stejný výsledek v m³ na kus', () => {
    change({
      pieces: [{ ...piece, fill: 0.015 }],
      fill: { ...LISTED, method: 'm3PerPiece', cuts: [{ lengthMm: 250, fill: 0.0075 }] },
    });
    expect(blockFill(p).total.litres).toBeCloseTo(600, 9);
  });
});

describe('výplň podle plochy a dutin', () => {
  it('5 m² po 120 l je 0,600 m³ a spotřeba na kus se nepřičte', () => {
    change({ fill: { ...LISTED, method: 'lPerM2', perM2: 120 } });
    expect(blockFill(p).total).toEqual({
      litres: expect.closeTo(600, 9),
      pieces: 41,
      missing: 0,
    });
  });

  it('dutiny: dořez má jen to, co v něm zůstalo, neznámé drážky zůstanou nevyřešené', () => {
    const cavities = [
      { atMm: 30, lengthMm: 200, widthMm: 200 },
      { atMm: 270, lengthMm: 200, widthMm: 200 },
    ];
    change({
      pieces: [{ ...piece, cavities, fill: null }],
      fill: { ...LISTED, method: 'cavity', cuts: [] },
    });
    expect(blockFill(p).total).toMatchObject({ litres: 0, missing: 41 });
    change({ pieces: [{ ...piece, cavities, fill: null, groovesL: 0 }] });
    // 2 × 200 × 200 × 250 mm = 20 l na kus, půlka má jednu dutinu
    expect(blockFill(p).total).toEqual({
      litres: expect.closeTo(39 * 20 + 2 * 10, 9),
      pieces: 41,
      missing: 0,
    });
    change({ pieces: [{ ...piece, cavities, fill: null, groovesL: 2 }] });
    expect(blockFill(p).total.missing).toBe(2);
  });
});

describe('etapy a opravy', () => {
  it('rozdělení do etap zachová celkový objem a dořezy nesdílí přes etapu', () => {
    run(saveBlockWalls({ ids: [wall().id], stage: 1, rowStages: [{ from: 2, to: 2, stage: 2 }] }));
    const f = blockFill(p);
    expect(f.pours.map((x) => [x.stage, x.litres])).toEqual([
      [1, 300],
      [2, 300],
    ]);
    expect(f.total.litres).toBe(600);
    expect(f.rows.map((x) => x.litres)).toEqual([300, 300]);
    expect(foundationOrders(p).parts.map((x) => x.volumeM3)).toEqual([0.3, 0.3]);
  });

  it('ruční oprava se započte jednou a potřebuje důvod', () => {
    const fillFixes = [{ litres: -40, note: 'uzavřená dutina u prostupu' }];
    run(saveBlockWalls({ ids: [wall().id], fillFixes }));
    const f = blockFill(p);
    expect(f.total.litres).toBe(560);
    expect(f.fixedLitres).toBe(-40);
    expect(f.pours[0]!.litres).toBe(560);
    expect(() =>
      run(saveBlockWalls({ ids: [wall().id], fillFixes: [{ litres: 5, note: '' }] })),
    ).toThrow();
  });

  it('upozorní na výšku betonáže nad údaj výrobce, etapy nemění', () => {
    change({ maxPourMm: 250 });
    expect(blockFill(p).tooHigh).toEqual([{ wallId: wall().id, stage: null, mm: 500, maxMm: 250 }]);
    run(saveBlockWalls({ ids: [wall().id], rowStages: [{ from: 2, to: 2, stage: 2 }] }));
    expect(blockFill(p).tooHigh).toEqual([]);
  });
});
