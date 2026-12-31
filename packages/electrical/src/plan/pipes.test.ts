import {
  type Command,
  type Id,
  type PipeMedium,
  type Point,
  type Project,
  type RouteDiscipline,
  type UnitKind,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { addRiser, addRoom, addRoutePath, addWalls, setRouteDiscipline } from '@ed/geometry';
import { UNIT_PORTS, saveUnit, setRoomHeat } from '@ed/services';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DrawingItem, DrawingText } from '../panel/drawing';
import { type FloorDrawingOptions, floorDrawing, floorDrawingDxf } from './floor-drawing';
import type { FloorTrade } from './floor-trades';
import { floorHasTrade, placeLabels } from './pipes';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let low: Id;
let up: Id;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const tr = (k: string, params?: Record<string, unknown>) =>
  params ? `${k}${JSON.stringify(params)}` : k;

function pipe(
  discipline: RouteDiscipline,
  medium: PipeMedium | null,
  diameterMm: number | null,
  points: Point[],
  zMm = 0,
) {
  const known = new Set(Object.keys(p.routes));
  run(addRoutePath({ floorId: low, points, laying: 'trunking', zMm }));
  const id = Object.keys(p.routes).find((x) => !known.has(x)) as Id;
  run(setRouteDiscipline({ id, discipline, medium, diameterMm, boreMm: null }));
  return id;
}
function unit(kind: UnitKind, x: number, y: number, name = '', flow: number | null = null) {
  run(
    saveUnit({
      floorId: low,
      x,
      y,
      kind,
      name,
      ports: UNIT_PORTS[kind].map(({ medium }) => ({ medium, flow, zMm: null })),
    }),
  );
}
const draw = (trade?: FloorTrade, o: Partial<FloorDrawingOptions> = {}, floor = low) =>
  floorDrawing(p, floor, { scale: 50, format: 'A3', trade, ...o }, () => null, new Map(), tr, {
    date: '31. 12. 2026',
  });
const texts = (items: readonly DrawingItem[]) =>
  items.filter((i): i is DrawingText => i.kind === 'text').map((i) => i.text);
const strokes = (items: readonly DrawingItem[]) =>
  new Set(items.flatMap((i) => (i.kind === 'text' ? [] : [i.stroke])));

beforeEach(() => {
  ids = createSeededIdGenerator(7);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: '1.NP' }));
  run(addFloor({ name: '2.NP' }));
  [low, up] = p.floorOrder as [Id, Id];
  run(
    addWalls({
      floorId: low,
      points: [
        { x: 0, y: 0 },
        { x: 8000, y: 0 },
        { x: 8000, y: 6000 },
        { x: 0, y: 6000 },
      ],
      closed: true,
      thicknessMm: 200,
    }),
  );
  pipe('water', 'cold', 25, [
    { x: 1000, y: 1000 },
    { x: 6000, y: 1000 },
  ]);
  pipe('ventilation', 'supplyAir', 160, [
    { x: 1000, y: 3000 },
    { x: 6000, y: 3000 },
  ]);
  unit('waterInlet', 1000, 1000, 'Přípojka');
  unit('ahu', 1000, 3000);
  unit('supplyVent', 6000, 3000, '', 90);
});

describe('rozvody TZB ve výkresu podlaží', () => {
  it('elektro výkres je bez potrubí a cizí rozvod nemění jeho rozsah', () => {
    const before = draw().toModel;
    pipe('water', 'irrigation', 32, [
      { x: 1000, y: 1000 },
      { x: 90000, y: 1000 },
    ]);
    const d = draw();
    expect(d.toModel).toEqual(before);
    expect(d.fits).toBe(true);
    expect([...strokes(d.sheet.items)]).not.toContain('cold');
    expect(draw('water').fits).toBe(false);
  });

  it('voda: čára média, popis s průměrem, zařízení, legenda; větrání ne', () => {
    const { items } = draw('water').sheet;
    const s = strokes(items);
    expect(s.has('cold')).toBe(true);
    expect(s.has('supplyAir')).toBe(false);
    const t = texts(items);
    expect(t).toContain('floorDrawing.pipe.cold Ø25');
    expect(t).toContain('Přípojka');
    expect(t.filter((x) => x === 'services.short.waterInlet')).toHaveLength(2); // výkres a legenda
    expect(t).toContain('services.kind.waterInlet');
    expect(t).not.toContain('services.kind.ahu');
    expect(t).toContain('floorDrawing.pipeLegend.cold');
    expect(t).toContain('floorDrawing.title.water{"floor":"1.NP"}');
  });

  it('větrání: průtok úseku i vyústky; bez průměru a průtoku se nic nedoplní', () => {
    const t = texts(draw('ventilation').sheet.items);
    const flow = 'floorDrawing.airFlow{"flow":"90"}';
    expect(t).toContain(`floorDrawing.pipe.supplyAir Ø160 · ${flow}`);
    expect(t).toContain(flow);
    pipe('ventilation', 'extractAir', null, [
      { x: 1000, y: 5000 },
      { x: 6000, y: 5000 },
    ]);
    expect(texts(draw('ventilation').sheet.items)).toContain('floorDrawing.pipe.extractAir');
  });

  it('kanalizace: spád v popisku a šipka od vyššího konce k nižšímu', () => {
    const id = pipe('waste', null, 110, [
      { x: 1000, y: 5000 },
      { x: 6000, y: 5000 },
    ]);
    const edge = Object.values(p.routeEdges).find((e) => e.routeId === id)!;
    const right = [edge.a, edge.b].find((n) => p.routeNodes[n]!.x === 6000)!;
    p = { ...p, routeNodes: { ...p.routeNodes, [right]: { ...p.routeNodes[right]!, zMm: -100 } } };
    const { items } = draw('water').sheet;
    expect(texts(items)).toContain(
      'floorDrawing.pipe.sewage Ø110 · floorDrawing.slope{"slope":"2"}',
    );
    const arrow = items.find((i) => i.kind === 'line' && i.fill && i.stroke === 'sewage');
    const xs = arrow!.kind === 'line' ? arrow!.pts.map((q) => q[0]) : [];
    expect(xs[0]).toBe(Math.max(...xs));
  });

  it('stoupačka je na obou podlažích a říká, kam vede', () => {
    const from = Object.values(p.routeNodes).find((n) => n.x === 6000 && n.y === 1000)!;
    run(addRiser({ nodeId: from.id, toFloorId: up, zMm: 0 }));
    expect(texts(draw('water').sheet.items)).toContain('floorDrawing.riserTo{"floor":"2.NP"}');
    const t = texts(draw('water', {}, up).sheet.items);
    expect(t).toContain('floorDrawing.riserTo{"floor":"1.NP"}');
    expect(t).toContain('floorDrawing.pipeRiser');
  });

  it('koordinační výkres nese všechny profese, DXF každou ve své vrstvě', () => {
    const layers = floorDrawingDxf(draw('all')).layers.map((l) => l.name);
    expect(layers).toContain('V-VODA');
    expect(layers).toContain('VZT-POTRUBI');
    expect(layers).not.toContain('T-TOPENI');
  });

  it('které podlaží má v profesi co tisknout', () => {
    expect(floorHasTrade(p, low, 'water')).toBe(true);
    expect(floorHasTrade(p, up, 'water')).toBe(false);
    expect(floorHasTrade(p, low, 'earthing')).toBe(false);
    expect(floorHasTrade(p, up)).toBe(true);
    // podlahové topení místnosti stačí, i když rozdělovač je jinde
    run(
      addRoom({
        floorId: low,
        boundary: { kind: 'auto', seed: { x: 4000, y: 2000 } },
        number: '1',
        name: 'Pokoj',
      }),
    );
    const roomId = Object.keys(p.rooms)[0] as Id;
    expect(floorHasTrade(p, low, 'heating')).toBe(false);
    run(saveUnit({ floorId: up, x: 500, y: 500, kind: 'manifold', name: '' }));
    const manifoldId = Object.values(p.units).find((u) => u.kind === 'manifold')!.id;
    run(setRoomHeat({ id: roomId, heat: { floor: { manifoldId, spacingMm: 150 } } }));
    expect(floorHasTrade(p, low, 'heating')).toBe(true);
    expect(texts(draw('heating').sheet.items).join()).toContain(
      'floorDrawing.floorHeat{"spacing":150}',
    );
  });

  it('dlouhá legenda se stáhne a nepřeteče přes razítko', () => {
    Object.keys(UNIT_PORTS).forEach((kind, i) =>
      unit(kind as UnitKind, 500 + (i % 8) * 900, 1500 + Math.floor(i / 8) * 1500),
    );
    const { items, height } = draw('all').sheet;
    const legend = items.filter(
      (i): i is DrawingText => i.kind === 'text' && i.text.startsWith('services.kind.'),
    );
    expect(legend).toHaveLength(Object.keys(UNIT_PORTS).length);
    expect(Math.max(...legend.map((i) => i.y))).toBeLessThan(height - 10 - 44);
  });
});

describe('umístění popisků', () => {
  const along = (y: number) =>
    ({
      layer: 'water',
      along: [
        [0, y],
        [60, y],
      ],
      lines: ['SV Ø25'],
    }) as const;
  it('souběžné trubky nemají popisky přes sebe', () => {
    const got = placeLabels(
      [0, 1, 2].map((y) => ({ ...along(y), lines: ['SV Ø25'] }) as never),
      [],
    );
    expect(got).toHaveLength(3);
    for (const [i, a] of got.entries())
      for (const b of got.slice(i + 1))
        expect(Math.abs(a.x - b.x) > 5 || Math.abs(a.y - b.y) >= 1.7).toBe(true);
  });
  it('popisek úseku, pro který není místo, se vynechá; název značky zůstane', () => {
    const wall: DrawingItem = { kind: 'rect', x: -50, y: -50, w: 200, h: 100, stroke: 'thin' };
    expect(placeLabels([along(0) as never], [wall])).toEqual([]);
    expect(
      placeLabels([{ layer: 'water', around: [0, 0], r: 2, lines: ['A'] }], [wall]),
    ).toHaveLength(1);
  });
});
