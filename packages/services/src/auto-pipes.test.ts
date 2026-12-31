import {
  type Command,
  type Id,
  type PipeMedium,
  type Project,
  type UnitKind,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import {
  addOpening,
  addRoom,
  addRoutePath,
  addWalls,
  setRouteDiscipline,
  setRouteEdgeLocked,
} from '@ed/geometry';
import { beforeEach, describe, expect, it } from 'vitest';
import { type AutoPipeOptions, proposePipes } from './auto-pipes';
import { serviceReport } from './network';
import { saveUnit, setServiceSettings } from './units';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const propose = (o: Partial<AutoPipeOptions> = {}) => proposePipes(p, { ids, ...o });

/** Dvě místnosti vedle sebe s dveřmi v příčce. */
function rooms(floor: Id) {
  const at = (list: [number, number][]) => list.map(([x, y]) => ({ x, y }));
  run(
    addWalls({
      floorId: floor,
      points: at([
        [0, 0],
        [9000, 0],
        [9000, 5000],
        [0, 5000],
      ]),
      closed: true,
      thicknessMm: 200,
    }),
  );
  const known = new Set(Object.keys(p.walls));
  run(
    addWalls({
      floorId: floor,
      points: at([
        [4500, 0],
        [4500, 5000],
      ]),
      thicknessMm: 100,
    }),
  );
  const inner = Object.values(p.walls).find(
    (w) =>
      !known.has(w.id) &&
      p.wallNodes[w.startNode]!.x === 4500 &&
      p.wallNodes[w.endNode]!.x === 4500,
  )!;
  run(addOpening({ wallId: inner.id, kind: 'door', offsetMm: 3500 }));
  for (const x of [2000, 7000])
    run(addRoom({ floorId: floor, boundary: { kind: 'auto', seed: { x, y: 2500 } } }));
}
function unit(
  kind: UnitKind,
  x: number,
  y: number,
  floor = floorId,
  z: Partial<Record<PipeMedium, number>> = {},
) {
  const known = new Set(Object.keys(p.units));
  run(saveUnit({ floorId: floor, x, y, kind, name: '' }));
  const id = Object.keys(p.units).find((u) => !known.has(u)) as Id;
  const u = p.units[id]!;
  if (Object.keys(z).length)
    run(
      saveUnit({
        ...u,
        ports: u.ports.map((q) => ({ ...q, zMm: z[q.medium] ?? q.zMm })),
      }),
    );
  return id;
}
const open = (q: Project, medium: PipeMedium) =>
  serviceReport(q).issues.filter((x) => x.code === 'portOpen' && x.medium === medium);
const edgesOf = (q: Project, medium: PipeMedium) =>
  Object.values(q.routeEdges).filter((e) => {
    const r = q.routes[e.routeId]!;
    return (r.discipline === 'waste' ? 'sewage' : r.medium) === medium;
  });

beforeEach(() => {
  ids = createSeededIdGenerator(11);
  p = createProject({ name: 'Trasy' }, ids);
  run(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
  rooms(floorId);
});

/** Přívod, ohřívač a odpad vlevo; umyvadlo a WC vpravo. */
function bathroom() {
  unit('waterInlet', 400, 400);
  unit('waterHeater', 400, 2000);
  unit('sewerOutlet', 400, 4500, floorId, { sewage: -400 });
  return [unit('washbasin', 8600, 1000), unit('wc', 8600, 3500)];
}

describe('voda', () => {
  it('spojí všechna zařízení se zdrojem stromem bez smyček', () => {
    bathroom();
    const plan = propose({ groups: ['water'] });
    expect(plan.warnings).toEqual([]);
    expect(plan.media.map((m) => [m.medium, m.connected])).toEqual([
      ['cold', 3],
      ['hot', 1],
    ]);
    for (const m of ['cold', 'hot'] as const) {
      expect(open(plan.preview, m)).toEqual([]);
      const edges = edgesOf(plan.preview, m);
      expect(new Set(edges.flatMap((e) => [e.a, e.b])).size).toBe(edges.length + 1);
      expect(edges.every((e) => e.origin === 'auto' && !e.locked)).toBe(true);
    }
    const codes = new Set(plan.issues.map((x) => x.code));
    for (const code of ['loop', 'deadEnd', 'noSource', 'noMedium'])
      expect(codes.has(code as never)).toBe(false);
    expect(plan.media[0]!.lengthMm).toBeGreaterThan(8000);
  });

  it('vede každý úsek mezi odbočkami jako vlastní trasu', () => {
    bathroom();
    const { preview } = propose({ groups: ['water'] });
    const cold = edgesOf(preview, 'cold');
    expect(new Set(cold.map((e) => e.routeId)).size).toBeGreaterThan(2);
    const degree = new Map<Id, Set<Id>>();
    for (const e of cold)
      for (const n of [e.a, e.b]) degree.set(n, (degree.get(n) ?? new Set()).add(e.routeId));
    for (const n of degree.keys()) {
      const count = cold.filter((e) => e.a === n || e.b === n).length;
      if (count > 2) expect(degree.get(n)!.size).toBe(count);
    }
  });

  it('souběžná voda neleží na sobě', () => {
    bathroom();
    const { preview } = propose({ groups: ['water'] });
    const xy = (m: PipeMedium) =>
      new Set(
        edgesOf(preview, m)
          .flatMap((e) => [e.a, e.b])
          .map(
            (n) =>
              `${Math.round(preview.routeNodes[n]!.x)},${Math.round(preview.routeNodes[n]!.y)}`,
          ),
      );
    const shared = [...xy('cold')].filter((k) => xy('hot').has(k));
    // společné jsou jen polohy zařízení s oběma přípojkami
    expect(shared.length).toBeLessThanOrEqual(2);
  });

  it('bez zdroje nic nenavrhne a řekne to', () => {
    const basin = unit('washbasin', 8600, 1000);
    const plan = propose({ groups: ['water'] });
    expect(plan.commands).toEqual([]);
    expect(plan.warnings).toEqual([
      { code: 'noRoot', medium: 'cold', unitIds: [basin] },
      { code: 'noRoot', medium: 'hot', unitIds: [basin] },
    ]);
  });

  it('použije zadanou výšku', () => {
    bathroom();
    const { preview } = propose({
      groups: ['water'],
      levels: { water: { laying: 'ceilingConduit', zMm: 2300 } },
    });
    const edges = edgesOf(preview, 'cold');
    expect(edges.every((e) => preview.routeNodes[e.a]!.zMm === 2300)).toBe(true);
    expect(edges.every((e) => e.laying === 'ceilingConduit')).toBe(true);
  });

  it('nové spuštění nahradí předchozí návrh a nepřidá nic navíc', () => {
    bathroom();
    const first = propose({ groups: ['water'] });
    p = first.preview;
    const again = propose({ groups: ['water'] });
    expect(again.removed).toBe(first.added);
    expect(again.added).toBe(first.added);
    expect(Object.keys(again.preview.routeEdges)).toHaveLength(first.added);
    expect(Object.keys(again.preview.routes)).toHaveLength(Object.keys(p.routes).length);
    expect(Object.keys(again.preview.routeNodes)).toHaveLength(Object.keys(p.routeNodes).length);
  });
});

describe('ruční a zamčené potrubí', () => {
  function manual() {
    run(
      addRoutePath({
        floorId,
        points: [
          { x: 400, y: 400 },
          { x: 400, y: 1000 },
          { x: 4000, y: 1000 },
        ],
        laying: 'floorConduit',
        zMm: 0,
      }),
    );
    const id = Object.keys(p.routes)[0] as Id;
    run(setRouteDiscipline({ id, discipline: 'water', medium: 'cold', diameterMm: 25 }));
    return id;
  }

  it('zůstane beze změny a návrh na něj naváže', () => {
    unit('waterInlet', 400, 400);
    unit('washbasin', 8600, 1000);
    manual();
    const before = structuredClone({ e: p.routeEdges, n: p.routeNodes, r: p.routes });
    const plan = propose({ groups: ['water'] });
    expect(plan.removed).toBe(0);
    expect(plan.preview.routeEdges).toMatchObject(before.e);
    expect(plan.preview.routeNodes).toMatchObject(before.n);
    expect(plan.preview.routes).toMatchObject(before.r);
    expect(open(plan.preview, 'cold')).toEqual([]);
    expect(plan.issues.filter((x) => x.code === 'loop' || x.code === 'deadEnd')).toEqual([]);
    // využije nakreslený kus, sama vede jen zbytek
    expect(plan.media[0]!.lengthMm).toBeLessThan(8000);
  });

  it('zamčený automatický úsek se nenahradí', () => {
    bathroom();
    p = propose({ groups: ['water'] }).preview;
    const edge = edgesOf(p, 'cold')[0]!;
    run(setRouteEdgeLocked({ id: edge.id, locked: true }));
    const plan = propose({ groups: ['water'] });
    expect(plan.preview.routeEdges[edge.id]).toEqual(p.routeEdges[edge.id]);
    expect(open(plan.preview, 'cold')).toEqual([]);
    expect(plan.issues.filter((x) => x.code === 'loop')).toEqual([]);
  });

  it('jiná média návrh nemění', () => {
    bathroom();
    run(setServiceSettings({ ...p.serviceSettings!, minSlopePct: 2 }));
    p = propose({ groups: ['waste'] }).preview;
    const waste = edgesOf(p, 'sewage').map((e) => e.id);
    const { preview } = propose({ groups: ['water'] });
    expect(edgesOf(preview, 'sewage').map((e) => e.id)).toEqual(waste);
  });
});

describe('kanalizace', () => {
  it('bez zadaného spádu se nenavrhne', () => {
    const leaves = bathroom();
    const plan = propose({ groups: ['waste'] });
    expect(plan.commands).toEqual([]);
    expect(plan.warnings).toEqual([{ code: 'noSlope', medium: 'sewage', unitIds: leaves }]);
  });

  it('stoupá od napojení zadaným spádem', () => {
    bathroom();
    run(setServiceSettings({ ...p.serviceSettings!, minSlopePct: 2 }));
    const plan = propose({ groups: ['waste'] });
    const q = plan.preview;
    const z = edgesOf(q, 'sewage').flatMap((e) => [q.routeNodes[e.a]!.zMm, q.routeNodes[e.b]!.zMm]);
    expect(Math.min(...z)).toBe(-400);
    expect(Math.max(...z)).toBeGreaterThan(-400 + 8000 * 0.02);
    expect(open(q, 'sewage')).toEqual([]);
    expect(
      plan.issues.filter(
        (x) => x.code === 'backfall' || x.code === 'lowSlope' || x.code === 'loop',
      ),
    ).toEqual([]);
  });
});

describe('vzduch', () => {
  it('spojí jednotku s ventily a venkovními mřížkami', () => {
    unit('ahu', 1000, 1000);
    unit('supplyVent', 7000, 2500);
    unit('extractVent', 7000, 1000);
    unit('outdoorGrille', 300, 3000);
    unit('exhaustGrille', 300, 4500);
    const plan = propose({ groups: ['air'] });
    expect(plan.warnings).toEqual([]);
    expect(plan.media.map((m) => m.connected)).toEqual([1, 1, 1, 1]);
    for (const m of plan.media) expect(open(plan.preview, m.medium)).toEqual([]);
  });
});

describe('více podlaží', () => {
  let upper: Id;
  beforeEach(() => {
    run(addFloor({ name: '2.NP', clearHeightMm: 2600 }));
    upper = p.floorOrder.find((f) => f !== floorId)!;
    rooms(upper);
    bathroom();
    unit('washbasin', 8600, 1200, upper);
    unit('wc', 8600, 3300, upper);
    run(setServiceSettings({ ...p.serviceSettings!, minSlopePct: 2 }));
  });

  it('spojí je jednou šachtou s rozestupem médií', () => {
    const plan = propose({ groups: ['waste', 'water'] });
    expect(plan.warnings).toEqual([]);
    const q = plan.preview;
    const risers = Object.values(q.routeEdges).filter(
      (e) => q.routeNodes[e.a]!.floorId !== q.routeNodes[e.b]!.floorId,
    );
    expect(risers).toHaveLength(3);
    expect(risers.every((e) => e.laying === 'riser')).toBe(true);
    const x = new Set(risers.map((e) => `${q.routeNodes[e.a]!.x},${q.routeNodes[e.a]!.y}`));
    expect(x.size).toBe(3);
    for (const m of ['sewage', 'cold', 'hot'] as const) expect(open(q, m)).toEqual([]);
    expect(
      plan.issues.filter(
        (i) => i.code === 'backfall' || i.code === 'lowSlope' || i.code === 'loop',
      ),
    ).toEqual([]);
  });

  it('šachta vede u zvoleného zařízení', () => {
    const at = unit('floorDrain', 1500, 3500, upper);
    const q = propose({ groups: ['waste', 'water'], shaftUnitId: at }).preview;
    const riser = Object.values(q.routeEdges).filter((e) => e.laying === 'riser');
    expect(riser).toHaveLength(3);
    for (const e of riser)
      expect(Math.hypot(q.routeNodes[e.a]!.x - 1500, q.routeNodes[e.a]!.y - 3500)).toBeLessThan(
        600,
      );
  });
});
