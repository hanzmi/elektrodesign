import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveFoundationFeature,
  saveFoundationStrip,
  setFoundation,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { foundationPlan } from './foundation-plan';
import { foundationTrace } from './foundation-trace';
import { foundationTakeoff } from './foundation';
import { type RoutePoint, addRiser, addRoutePath } from './route-commands';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floor: Id;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const pt = (x: number, y: number, zMm: number): RoutePoint => ({ x, y, zMm });
type Pipe = NonNullable<Parameters<typeof addRoutePath>[0]['pipe']>;
const waste: Pipe = { discipline: 'waste', diameterMm: 110 };
/** Nakreslí trasu a vrátí ID jejích úseků v pořadí. */
const pipe = (points: RoutePoint[], spec: Pipe = waste) => {
  const before = new Set(Object.keys(p.routeEdges));
  run(addRoutePath({ floorId: floor, points, laying: 'floorConduit', zMm: 0, pipe: spec }));
  return (Object.keys(p.routeEdges) as Id[]).filter((x) => !before.has(x));
};
const trace = (id: Id, at?: { x: number; y: number }) =>
  foundationTrace(p, foundationPlan(p), id, at)!;

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  floor = p.floorOrder[0]!;
  const box = [
    { x: 0, y: 0 },
    { x: 10_000, y: 0 },
    { x: 10_000, y: 8000 },
    { x: 0, y: 8000 },
  ];
  run(
    setFoundation({
      outline: { kind: 'own', polygons: [box] },
      slab: { thicknessMm: 150, overhangMm: 0, concrete: 'C', mesh: '', meshLayers: 1 },
      layers: [{ name: 'Štěrk', thicknessMm: 200 }],
    }),
  );
  const axes = box.map((a, i) => ({ floorId: floor, a, b: box[(i + 1) % 4]! }));
  run(saveFoundationStrip({ name: 'Pas', widthMm: 600, heightMm: 800, topMm: -150, axes }));
});

describe('sledování trasy (#295)', () => {
  it('WC, deska a potrubí mezi pasy s odskokem 250 mm', () => {
    const [drop, shift, on] = pipe([
      pt(3000, 3000, 100),
      pt(3000, 3000, -500),
      pt(3250, 3000, -505),
      pt(3250, 6000, -565),
    ]);
    const saved = p;
    const quantities = foundationTakeoff(p);
    const t = trace(drop!);
    expect(t.origin).toEqual({ x: 3000, y: 3000 });
    expect(t.steps.map((x) => [x.edgeId, x.parentId, x.link, x.side])).toEqual([
      [drop, null, 'start', 'down'],
      [shift, drop, 'node', 'down'],
      [on, shift, 'node', 'down'],
    ]);
    expect(t.steps.map((x) => Math.round(x.offsetMm))).toEqual([0, 250, 3010]);
    expect(t.steps[0]).toMatchObject({
      levels: [floor, 'slab', 'layers', 'services'],
      slab: { x: 3000, y: 3000, zMm: -75, openingId: null },
      fallPct: null,
      lengthMm: 600,
    });
    expect(t.steps[1]!.fallPct).toBeCloseTo(2, 9);
    expect(t.steps[2]).toMatchObject({ levels: ['services'], slab: null, strips: [] });
    // chybějící otvor se jen ohlásí, projekt ani výměry se nezmění
    expect(p).toBe(saved);
    expect(foundationTakeoff(p)).toEqual(quantities);

    run(
      saveFoundationFeature({
        kind: 'opening',
        cutsMesh: false,
        shape: { kind: 'circle', x: 3000, y: 3000, diameterMm: 160 },
      }),
    );
    expect(trace(drop!).steps[0]!.slab!.openingId).toBe(p.foundation!.features[0]!.id);
  });

  it('od spodního konce jde nahoru a pokles má opačné znaménko', () => {
    const [drop, on] = pipe([pt(3000, 3000, 100), pt(3000, 3000, -500), pt(6000, 3000, -560)]);
    const t = trace(on!);
    expect(t.steps.map((x) => [x.edgeId, x.side])).toEqual([
      [on, 'down'],
      [drop, 'up'],
    ]);
    expect(t.steps[0]!.fallPct).toBeCloseTo(2, 9);
    expect(t.steps[1]!.to.zMm).toBe(100);
  });

  it('průchod pasem hlásí jen ve výšce betonu', () => {
    const [through] = pipe([pt(5000, 4000, -500), pt(5000, 9000, -500)]);
    const [under] = pipe([pt(6000, 4000, -1200), pt(6000, 9000, -1200)]);
    const [stripId] = p.foundation!.strips.map((x) => x.id);
    expect(trace(through!).steps[0]).toMatchObject({
      levels: ['services', 'strips'],
      strips: [{ stripId, lowMm: -500, highMm: -500 }],
    });
    expect(trace(under!).steps[0]).toMatchObject({ levels: ['services'], strips: [] });
  });

  it('rozvětvená stoupačka ukáže obě větve, souběžná trasa ve stejném místě spojená není', () => {
    const [drop] = pipe([pt(3000, 3000, 100), pt(3000, 3000, -500)]);
    const end = p.routeEdges[drop!]!.b;
    const [left] = pipe([{ nodeId: end }, pt(1000, 3000, -540)]);
    // druhá trasa začíná přesně ve stejném místě, ale vlastním uzlem
    const [right] = pipe([pt(3000, 3000, -500), pt(6000, 3000, -560)]);
    const [other] = pipe([pt(3000, 1000, -900), pt(3000, 6000, -900)]);
    pipe([pt(3000, 3000, -500), pt(3000, 5000, -500)], {
      discipline: 'water',
      medium: 'cold',
    });
    const t = trace(drop!);
    expect(t.steps.map((x) => [x.edgeId, x.parentId, x.link, x.branch])).toEqual([
      [drop, null, 'start', false],
      [right, drop, 'place', true],
      [left, drop, 'node', true],
    ]);
    expect(t.near).toEqual([{ edgeId: other, label: expect.any(String), distanceMm: 0 }]);
  });

  it('stoupačka přes podlaží a svislý vývod uzemnění', () => {
    run(addFloor({ name: 'Patro', elevationMm: 2900, clearHeightMm: 2600 }));
    const upper = p.floorOrder.find((x) => x !== floor)!;
    const [low] = pipe([pt(4000, 4000, -500), pt(4000, 4000, 200)]);
    run(addRiser({ nodeId: p.routeEdges[low!]!.b, toFloorId: upper, zMm: 300 }));
    const riser = Object.values(p.routeEdges).find((e) => e.laying === 'riser')!;
    const t = trace(riser.id);
    expect(t.steps.map((x) => [x.edgeId, x.levels])).toEqual([
      [riser.id, [upper, floor]],
      [low, [floor, 'slab', 'layers', 'services']],
    ]);
    const [lead] = pipe([pt(0, 4000, -700), pt(0, 4000, 500)], {
      discipline: 'earthing',
      medium: 'electrode',
    });
    expect(trace(lead!).steps[0]).toMatchObject({ strips: [{ lowMm: -700, highMm: -150 }] });
  });

  it('studená a teplá voda se stejným koncem se spojí jen společným uzlem', () => {
    const [cold] = pipe([pt(1000, 1000, 0), pt(1000, 1000, -500)], {
      discipline: 'water',
      medium: 'cold',
    });
    pipe([pt(1000, 1000, -500), pt(2000, 1000, -500)], { discipline: 'water', medium: 'hot' });
    const t = trace(cold!);
    expect(t.steps.map((x) => x.edgeId)).toEqual([cold]);
    expect(t.near).toHaveLength(1);
  });

  it('smyčka skončí a neznámý úsek vrátí null', () => {
    const [a] = pipe([
      pt(1000, 1000, -500),
      pt(2000, 1000, -500),
      pt(2000, 2000, -500),
      pt(1000, 1000, -500),
    ]);
    expect(trace(a!).steps).toHaveLength(3);
    expect(foundationTrace(p, foundationPlan(p), 'x' as Id)).toBeNull();
  });
});
