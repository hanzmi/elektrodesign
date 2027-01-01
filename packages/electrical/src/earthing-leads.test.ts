import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type Project,
  addFloor,
  saveBarType,
  saveBlockType,
  addBlockWalls,
  saveBars,
  createProject,
  createSeededIdGenerator,
  execute,
  saveEarthDetail,
  saveEarthLead,
  saveFoundationStrip,
  setFoundation,
} from '@ed/core';
import {
  type AddEarthLead,
  addEarthLead,
  addRoutePath,
  moveRouteNode,
  placeDevice,
  removeDevice,
} from '@ed/geometry';
import { earthRuns, earthingNetwork, earthingQuantities } from '@ed/services';
import { beforeEach, describe, expect, it } from 'vitest';
import { earthingReport } from './earthing';
import { earthLeadItems, earthLeads, freeLeadEnds } from './earthing-leads';
import { earthingPurchase } from './earthing-purchase';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
const FEZN = 'FeZn 30 × 4';
const CYA = 'CYA 25';
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const at = (x: number, y: number, zMm?: number) => ({ x, y, ...(zMm !== undefined && { zMm }) });
const wire = (points: { x: number; y: number; zMm?: number }[], medium = 'electrode' as const) =>
  run(
    addRoutePath({
      floorId,
      points,
      laying: 'floorConduit',
      zMm: -600,
      pipe: { discipline: 'earthing', medium, material: FEZN },
    }),
  );
const met = (x: number, y: number) => {
  const id = ids.next();
  run(
    placeDevice({
      id,
      floorId,
      catalogCode: 'GEN-MET',
      placement: { kind: 'free', x, y, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 300,
    }),
  );
  return id;
};
const strip = () => Object.values(p.routeEdges)[0]!.id;
const lead = (c: Partial<AddEarthLead> = {}) =>
  run(
    addEarthLead({
      edgeId: strip(),
      x: 4000,
      y: 0,
      endZMm: 1400,
      parts: [
        { material: FEZN, finish: 'bare', toZMm: 200 },
        { material: CYA, finish: 'insulated', toZMm: null },
      ],
      ...c,
    }),
  );
const info = (i = 0) => earthLeads(p)[i]!;
const item = (code: string) => DEFAULT_CATALOG_CZ.items.find((x) => x.code === code) ?? null;

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
  wire([at(0, 0), at(10_000, 0)]);
});

describe('vývody ze zemniče', () => {
  it('vývod kontroluje vyztuženou řadu jen v její výšce a na jejím půdorysu', () => {
    run(saveBarType({ name: 'B500B', diameterMm: 10 }));
    run(
      saveBlockType({
        name: 'T25',
        heightMm: 250,
        widthMm: 250,
        pieces: [
          {
            kind: 'normal',
            code: '',
            lengthMm: 500,
            cavities: [],
            groovesL: null,
            fill: null,
            perPallet: null,
            stock: 0,
          },
        ],
      }),
    );
    run(
      addBlockWalls({
        typeId: p.foundation!.blockTypes[0]!.id,
        rows: 2,
        places: [
          { kind: 'own', floorId, baseMm: -800, a: at(3000, 0), b: at(5000, 0) },
          { kind: 'own', floorId, baseMm: -800, a: at(6000, 0), b: at(8000, 0) },
        ],
      }),
    );
    const wallId = p.foundation!.blockWalls[0]!.id;
    run(
      saveBars({
        mark: 'P1',
        typeId: p.foundation!.barTypes[0]!.id,
        targets: [{ kind: 'blocks', wallId }],
        placing: {
          kind: 'along',
          levels: [],
          rows: [{ row: 2, count: 2 }],
          startAddMm: 0,
          endAddMm: 0,
          lapZones: null,
          staggerMm: null,
        },
      }),
    );
    lead();
    lead({ x: 8000, edgeId: earthingNetwork(p).edges.find((e) => e.lengthM === 6)!.id });
    lead({
      x: 4500,
      edgeId: earthingNetwork(p).edges.find(
        (e) => e.lengthM === 4 && p.routeNodes[p.routeEdges[e.id]!.a]!.x === 4000,
      )!.id,
      endZMm: -580,
      parts: [{ material: FEZN, finish: 'bare', toZMm: null }],
    });
    expect(info().issues).toContain('rebarReview');
    expect(info().rebarReview).toMatchObject([
      { wallId, mark: 'P1', diameterMm: 10, row: 2, profileKnown: true },
    ]);
    expect(info(1).rebarReview).toEqual([]);
    expect(info(2).rebarReview).toEqual([]);
    run(
      saveBars({
        id: p.foundation!.bars[0]!.id,
        shape: {
          kind: 'straight',
          developedMm: 500,
          legsMm: [],
          ref: 'sum',
          radiusMm: null,
          bends: 0,
          hooksMm: 0,
        },
        placing: {
          kind: 'across',
          perPosition: 1,
          rule: { kind: 'spacing', firstMm: 0, lastMm: 0, spacingMm: 1000 },
        },
      }),
    );
    expect(info().rebarReview.map((x) => x.row)).toEqual([1, 2]);
    run(saveBars({ id: p.foundation!.bars[0]!.id, verticalStartMm: -500 }));
    expect(info().rebarReview.map((x) => x.row)).toEqual([2]);
    expect(info(2).rebarReview).toEqual([]);
  });

  it('holý 0,8 m a izolovaný 1,2 m s přídavkem 0,3 m dají 0,8 a 1,5 m, chránička je zvlášť', () => {
    lead({
      purpose: 'spare',
      endExtraMm: 300,
      items: [{ kind: 'sleeve', name: 'HDPE 50', fromMm: 500, lengthMm: 500 }],
    });
    const x = info();
    expect(x.lead.name).toBe('V01');
    expect(x.sections.map((s) => [s.material, s.finish, s.axisMm, s.mm])).toEqual([
      [FEZN, 'bare', 800, 800],
      [CYA, 'insulated', 1200, 1500],
    ]);
    expect(x).toMatchObject({ axisMm: 2000, mm: 2300, heightMm: 1400 });
    // nářez i výkaz berou totéž; napojení je T a přechod má jeden spoj
    const cya = earthRuns(p).filter((r) => r.material === CYA);
    expect(cya.map((r) => r.mm + r.startLapMm + r.endLapMm)).toEqual([1500]);
    expect(earthingQuantities(p).map((q) => [q.material, q.medium, q.qty])).toEqual([
      [FEZN, 'electrode', 10],
      [FEZN, 'bonding', expect.closeTo(0.8, 9)],
      [CYA, 'bonding', expect.closeTo(1.5, 9)],
    ]);
    expect(earthLeadItems(p)).toMatchObject([{ kind: 'sleeve', unit: 'm', qty: 0.5 }]);
    expect(
      earthingNetwork(p)
        .joints.map((j) => j.kind)
        .sort(),
    ).toEqual(['tee', 'transition']);
    run(saveEarthLead({ id: x.lead.id, extraIncluded: true }));
    expect(info().mm).toBe(2000);
  });
  it('souvislý vodič 2 m v návleku 0,6 m zůstane jedním dílem', () => {
    lead({
      parts: [{ material: CYA, finish: 'insulated', toZMm: null }],
      items: [{ kind: 'guard', name: 'Návlek', fromMm: 400, lengthMm: 600 }],
    });
    expect(info().sections).toMatchObject([{ mm: 2000 }]);
    expect(earthRuns(p).filter((r) => r.material === CYA)).toHaveLength(1);
    expect(earthingNetwork(p).joints).toHaveLength(1);
    expect(earthLeadItems(p)).toMatchObject([{ kind: 'guard', qty: 0.6 }]);
    run(
      saveEarthLead({
        id: info().lead.id,
        items: [{ kind: 'guard', name: 'Návlek', fromMm: 1800, lengthMm: 600 }],
      }),
    );
    expect(info().issues).toContain('itemOut');
  });
  it('stávající vývod se doplní bez další trasy, materiálu a svorky', () => {
    lead({ parts: [{ material: FEZN, finish: null, toZMm: null }] });
    run({ type: 'earthing.removeLead', payload: { id: info().lead.id } });
    run(
      saveEarthDetail({
        name: 'T',
        kinds: ['tee'],
        clamp: { name: 'SR 03', code: '', count: 1, packSize: null },
        asDefault: true,
      }),
    );
    const before = [earthingQuantities(p), earthingPurchase(p).lines, p.routeEdges];
    const [free, ...rest] = freeLeadEnds(p).filter((x) => x.at.zMm === 1400);
    expect(rest).toEqual([]);
    run(saveEarthLead({ endNodeId: free!.nodeId, purpose: 'spare', note: 'pro bránu' }));
    expect([earthingQuantities(p), earthingPurchase(p).lines, p.routeEdges]).toEqual(before);
    expect(info()).toMatchObject({ axisMm: 2000, issues: ['finish', 'joint'] });
    expect(() => run(saveEarthLead({ endNodeId: free!.nodeId }))).toThrow('už vývod je');
  });
  it('smazání přípojnice nechá trasu a ohlásí nevyřešený cíl', () => {
    const id = met(6000, 500);
    lead({ purpose: 'met', target: { kind: 'device', id } });
    expect(info()).toMatchObject({ target: { ok: true }, end: { x: 6000, y: 500 } });
    const edges = p.routeEdges;
    run(removeDevice({ id }));
    expect(p.routeEdges).toEqual(edges);
    expect(info().issues).toContain('targetLost');
    expect(info().target).toBeNull();
  });
  it('posunutý cíl se ohlásí a rezerva u přípojnice není připojení', () => {
    // samotný zemnič pod přípojnicí by platil za připojení
    const id = met(4000, 1000);
    lead({ purpose: 'met', target: { kind: 'device', id } });
    const codes = () => earthingReport(p, item).issues.map((x) => x.code);
    expect(codes()).not.toContain('metOpen');
    run(saveEarthLead({ id: info().lead.id, purpose: 'spare' }));
    expect(codes()).toContain('metOpen');
    expect(info().target).toMatchObject({ ok: false });
    run(saveEarthLead({ id: info().lead.id, purpose: 'met' }));
    run(moveRouteNode({ id: info().lead.endNodeId, x: 5000, y: 0 }));
    expect(info().issues).toContain('targetFar');
  });
  it('kóty od dvou hran, výška nad terénem a střet se sítí v desce', () => {
    const corner = [at(-250, -250), at(9750, -250), at(9750, 7750), at(-250, 7750)];
    run(
      saveFoundationStrip({
        name: 'Pas',
        widthMm: 500,
        heightMm: 800,
        topMm: -200,
        axes: corner.map((a, i) => ({ floorId, a, b: corner[(i + 1) % 4]! })),
      }),
    );
    lead({ x: 3000, heightFrom: 'ground' });
    // bez desky od vnějšího líce pasů, ne od úkosů v rozích
    expect(info().dims.map((d) => Math.round(d.mm))).toEqual([500, 3500]);
    expect(info().issues).toContain('ground');
    run(
      setFoundation({
        groundMm: -300,
        outline: { kind: 'strips' },
        slab: { thicknessMm: 150, overhangMm: 0, concrete: '', mesh: 'KARI', meshLayers: 1 },
      }),
    );
    const x = info();
    expect(x.heightMm).toBe(1700);
    expect(x.dims.map((d) => Math.round(d.mm))).toEqual([500, 3500]);
    expect(x.meetsMesh).toBe(true);
  });
  it('druhý vývod má další číslo a zamčený zemnič se nedělí', () => {
    lead();
    lead({ x: 8000, edgeId: earthingNetwork(p).edges.find((e) => e.lengthM === 6)!.id });
    expect(earthLeads(p).map((x) => x.lead.name)).toEqual(['V01', 'V02']);
    run({ type: 'route.setEdgeLocked', payload: { id: strip(), locked: true } });
    expect(() => lead({ x: 1000 })).toThrow('zamčený');
    expect(() =>
      lead({
        parts: [
          { material: CYA, finish: null, toZMm: 5000 },
          { material: CYA, finish: null, toZMm: null },
        ],
      }),
    ).toThrow();
  });
});
