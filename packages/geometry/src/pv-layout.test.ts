import {
  type Command,
  type EnergySettings,
  type Project,
  type PvField,
  type PvMount,
  type Roof,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveRoof,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { setFloorPlacement, addWalls } from './commands';
import { pointInPolygon } from './polygon';
import { bindPanelSlots, faceAzimuth, faceTilt, pvLayout, pvSurfaces } from './pv-layout';
import { buildingScene } from './twin';
import { roofSites, roofTakeoff } from './roof';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
// líc 10 × 8 m
beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  run(
    addWalls({
      floorId: p.floorOrder[0]!,
      points: [
        { x: 150, y: 150 },
        { x: 9850, y: 150 },
        { x: 9850, y: 7850 },
        { x: 150, y: 7850 },
      ],
      closed: true,
      thicknessMm: 300,
      heightMm: 3000,
      type: 'exterior',
    }),
  );
});
/** Střecha s okapem podél delší strany; `energy` má panel 1 × 2 m. */
function roof(kind: Roof['kind'], energy: Partial<EnergySettings> = {}, pitchDeg = 45) {
  const { outline } = roofSites(p, p.floorOrder[0]!)[0]!;
  const eaveSide = Math.hypot(outline[1]!.x - outline[0]!.x, 0) > 9000 ? 0 : 1;
  run(
    saveRoof({
      name: 'Střecha',
      floorId: p.floorOrder[0]!,
      outline,
      kind,
      pitchDeg,
      eaveSide,
    }),
  );
  p = {
    ...p,
    energy: {
      panel: { name: 'Panel', wp: 400, widthMm: 1000, heightMm: 2000 },
      topAzimuthDeg: 0,
      ...energy,
    },
  };
}
/** Plocha, která klesá k dolnímu okraji výkresu. */
const lower = () => pvSurfaces(p).find((s) => s.faces[0]!.plane.gy < -0.1)!;
const field = (mount: Partial<PvMount> = {}): PvField => ({
  id: 'f',
  name: 'Jih',
  kwp: 1,
  tiltDeg: 0,
  azimuthDeg: 0,
  lossPct: 0,
  mount: {
    roofId: lower().roofId,
    side: lower().side,
    portrait: true,
    marginMm: 0,
    gapMm: 0,
    without: [],
    ...mount,
  },
});

describe('panely na střeše', () => {
  it('sklon a azimut plochy podle natočení výkresu', () => {
    roof('gable', {}, 35);
    const azimuths = (top: number) =>
      roofTakeoff(p)
        .faces.map((f) => Math.round(faceAzimuth(f, top)))
        .sort((a, b) => a - b);
    expect(roofTakeoff(p).faces.map(faceTilt)).toEqual([
      expect.closeTo(35, 6),
      expect.closeTo(35, 6),
    ]);
    // nahoře sever: plochy k jihu a k severu
    expect(azimuths(0)).toEqual([0, 180]);
    expect(Math.round(faceAzimuth(lower().faces[0]!, 0))).toBe(0);
    // nahoře východ: dolní plocha klesá na západ
    expect(Math.round(faceAzimuth(lower().faces[0]!, 90))).toBe(90);
    expect(Math.round(faceAzimuth(lower().faces[0]!, 270))).toBe(-90);
  });

  it('obdélníková plocha: ruční výpočet řad a sloupců', () => {
    roof('gable');
    // 10 m × 4 / cos 45° = 5,657 m
    const at = (m: Partial<PvMount>) => pvLayout(p, field(m)).layout!;
    expect(at({}).count).toBe(10 * 2);
    expect(at({ portrait: false }).count).toBe(5 * 5);
    // 0,3 m od krajů a mezera 20 mm: (9,4 + 0,02) / 1,02 = 9 sloupců, (5,057 + 0,02) / 2,02 = 2 řady
    const real = at({ marginMm: 300, gapMm: 20 });
    expect(real.count).toBe(9 * 2);
    expect(real).toMatchObject({ kwp: 7.2, tiltDeg: expect.closeTo(45, 6) });
    expect(real.azimuthDeg).toBeCloseTo(0, 6);
    // volné místo je na obou krajích stejné: (10 − 9 × 1 − 8 × 0,02) / 2 = 0,42 m
    const xs = real.slots.flatMap((s) => s.corners.map((q) => q.x));
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([
      expect.closeTo(420, 3),
      expect.closeTo(9580, 3),
    ]);
    // rozměr v půdorysu je po spádu zkrácený
    const [a, b, c] = real.slots[0]!.corners;
    expect(Math.hypot(b!.x - a!.x, b!.y - a!.y)).toBeCloseTo(1000, 6);
    expect(Math.hypot(c!.x - b!.x, c!.y - b!.y)).toBeCloseTo(2000 / Math.SQRT2, 6);
  });

  it('trojúhelníková plocha valby: panely leží celé uvnitř a sloupce lícují', () => {
    roof('hip');
    for (const s of pvSurfaces(p)) {
      const f = field({ roofId: s.roofId, side: s.side, marginMm: 100, gapMm: 20 });
      const { slots } = pvLayout(p, f).layout!;
      expect(slots.length).toBeGreaterThan(0);
      for (const slot of slots) {
        const c = {
          x: slot.corners.reduce((t, q) => t + q.x, 0) / 4,
          y: slot.corners.reduce((t, q) => t + q.y, 0) / 4,
        };
        // o vlásek dovnitř, ať roh na hraně neplatí za venkovní
        for (const q of slot.corners)
          expect(
            pointInPolygon(
              { x: q.x + (c.x - q.x) * 1e-3, y: q.y + (c.y - q.y) * 1e-3 },
              s.faces[0]!.polygon,
            ),
          ).toBe(true);
      }
    }
    // delší plocha má dole širší řadu než nahoře
    const { slots } = pvLayout(p, field({ marginMm: 100, gapMm: 20 })).layout!;
    const row = (n: number) => slots.filter((s) => s.key.split(':')[1] === String(n)).length;
    expect(row(0)).toBeGreaterThan(row(1));
  });

  it('vynechaný panel se nepočítá, místo zůstane', () => {
    roof('gable');
    const { layout } = pvLayout(p, field({ without: ['0:0:0', '0:1:3', 'nic'] }));
    expect(layout!.slots).toHaveLength(20);
    expect(layout!.count).toBe(18);
  });

  it('chybějící podklady', () => {
    roof('gable', { topAzimuthDeg: undefined });
    expect(pvLayout(p, field()).issues).toEqual(['noAzimuth']);
    expect(pvLayout(p, field()).layout!.azimuthDeg).toBeNull();
    expect(pvLayout(p, field({ marginMm: 3000 })).issues).toEqual(['noAzimuth', 'noRoom']);
    expect(pvLayout(p, field({ roofId: 'jina' })).issues).toEqual(['noFace']);
    p = { ...p, energy: { ...p.energy, panel: undefined } };
    expect(pvLayout(p, field()).issues).toEqual(['noPanel']);
    // plochá střecha panely na ploše nemá
    run(saveRoof({ id: p.roofs![0]!.id, kind: 'flat' }));
    expect(pvSurfaces(p)).toEqual([]);
  });
});

it('sever a azimut střechy se přepočítají do souřadnic otočeného patra', () => {
  roof('gable');
  const before = buildingScene(p);
  const f = field();
  expect(pvLayout(p, f).layout!.azimuthDeg).toBeCloseTo(0);
  run(
    setFloorPlacement({ floorId: p.floorOrder[0]!, offsetMm: { x: 2000, y: 0 }, rotationDeg: 90 }),
  );
  const after = buildingScene(p);
  expect(after.floors[0]!.orientation?.north).toEqual({ x: -1, y: expect.closeTo(0, 6) });
  expect(pvLayout(p, f).layout!.azimuthDeg).toBeCloseTo(90);
  const parts = (s: typeof after) =>
    s.nodes.flatMap((n) => [...n.solids, ...n.faces].map((x) => [n.key, x.partKey]));
  expect(parts(after)).toEqual(parts(before));
  expect(buildingScene({ ...p, energy: {} }).orientation).toBeNull();
});
it('vynechaná místa přežijí změnu pořadí dílů, nejednoznačná místa se nepřenesou', () => {
  roof('gable');
  const slots = pvLayout(p, field()).layout!.slots;
  const [a, b] = slots;
  const split = [
    { ...a!, key: '1:0:0' },
    { ...b!, key: a!.key },
  ];
  expect(bindPanelSlots(split, [a!.anchor])).toEqual([]);
  expect(split.map((s) => s.used)).toEqual([false, true]);
  const conflict = [{ ...a! }, { ...a!, key: '1:0:0' }];
  expect(bindPanelSlots(conflict, [a!.anchor])).toEqual([a!.anchor]);
  expect(conflict.every((s) => s.used)).toBe(true);
  const stale = pvLayout(p, field({ without: [a!.anchor, '@0:0'] }));
  expect(stale.layout!.count).toBe(slots.length - 1);
  expect(stale.layout!.unmatched).toEqual(['@0:0']);
  expect(stale.issues).toContain('unmatched');
});
