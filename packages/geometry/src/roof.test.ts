import {
  type Command,
  type Project,
  type Roof,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  removeRoof,
  saveRoof,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { addWalls } from './commands';
import { roofSites, roofTakeoff } from './roof';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const RAD = Math.PI / 180;
function house(points: [number, number][]) {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  run(
    addWalls({
      floorId: p.floorOrder[0]!,
      points: points.map(([x, y]) => ({ x, y })),
      closed: true,
      thicknessMm: 300,
      heightMm: 3000,
      type: 'exterior',
    }),
  );
}
/** Přidá část nad půdorys `site`; strana 0 je podél nejdelší strany obrysu. */
function add(site: number, roof: Partial<Roof>) {
  const { outline } = roofSites(p, p.floorOrder[0]!)[site]!;
  run(
    saveRoof({
      name: 'Střecha',
      floorId: p.floorOrder[0]!,
      outline,
      kind: 'gable',
      pitchDeg: 45,
      ...roof,
    }),
  );
}
const long = (r: Roof) => {
  const [a, b] = r.outline;
  return Math.hypot(b!.x - a!.x, b!.y - a!.y) > 9000 ? 0 : 1;
};

describe('obdélníkový dům 10 × 8 m', () => {
  // líc 10 × 8 m
  beforeEach(() =>
    house([
      [150, 150],
      [9850, 150],
      [9850, 7850],
      [150, 7850],
    ]),
  );
  const side = () => long({ outline: roofSites(p, p.floorOrder[0]!)[0]!.outline } as Roof);

  it('sedlová: plocha, hřeben, okap, štíty a výška', () => {
    add(0, { eaveSide: side(), eaveMm: 500, vergeMm: 300 });
    const { roofs, issues, faces } = roofTakeoff(p);
    expect(issues).toEqual([]);
    expect(faces).toHaveLength(2);
    const [r] = roofs;
    expect(r!.areaM2).toBeCloseTo((10.6 * 9) / Math.cos(45 * RAD), 3);
    expect(r!.edges.ridge).toBeCloseTo(10.6, 3);
    expect(r!.edges.eave).toBeCloseTo(21.2, 3);
    expect(r!.edges.verge).toBeCloseTo((4 * 4.5) / Math.cos(45 * RAD), 3);
    expect(r!.edges.gable).toBeCloseTo(2 * 0.5 * 8 * 4, 1);
    expect(r!.edges).toMatchObject({ hip: 0, valley: 0 });
    expect(r!.baseMm).toBe(3000);
    expect(r!.topMm).toBeCloseTo(7000, -1);
  });
  it('valbová: nároží a kratší hřeben', () => {
    add(0, { kind: 'hip' });
    const [r] = roofTakeoff(p).roofs;
    expect(r!.areaM2).toBeCloseTo(80 / Math.cos(45 * RAD), 3);
    expect(r!.edges.ridge).toBeCloseTo(2, 3);
    expect(r!.edges.hip).toBeCloseTo(4 * Math.hypot(4, 4, 4), 3);
    expect(r!.edges.eave).toBeCloseTo(36, 3);
    expect(r!.edges.gable).toBe(0);
  });
  it('pultová a plochá', () => {
    add(0, { kind: 'shed', eaveSide: side(), pitchDeg: 10 });
    const [r] = roofTakeoff(p).roofs;
    const rise = 8 * Math.tan(10 * RAD);
    expect(r!.areaM2).toBeCloseTo(80 / Math.cos(10 * RAD), 3);
    expect(r!.edges.ridge).toBeCloseTo(10, 3);
    expect(r!.edges.eave).toBeCloseTo(10, 3);
    // dva trojúhelníky po stranách a obdélník pod horní hranou
    expect(r!.edges.gable).toBeCloseTo(8 * rise + 10 * rise, 1);
    run(saveRoof({ id: r!.roof.id, kind: 'flat', pitchDeg: null, eaveMm: 100 }));
    const [flat] = roofTakeoff(p).roofs;
    expect(flat!.areaM2).toBeCloseTo(10.2 * 8.2, 3);
    expect(flat!.edges.eave).toBeCloseTo(36.8, 3);
  });
  it('krokve podle rozteče a okna se odečtou ze skladby', () => {
    add(0, {
      eaveSide: side(),
      eaveMm: 500,
      rafters: { widthMm: 100, heightMm: 180, spacingMm: 900 },
      layers: [{ name: 'Taška', thicknessMm: 20 }],
      windows: [{ name: 'Okno', widthMm: 1000, heightMm: 1000, count: 2 }],
    });
    const [r] = roofTakeoff(p).roofs;
    // 9,9 m po nejvýš 0,9 m = 11 mezer, 12 krokví na každé straně
    expect(r!.rafters!.count).toBe(24);
    expect(r!.rafters!.lengthM).toBeCloseTo((24 * 4.5) / Math.cos(45 * RAD), 2);
    expect(r!.areaM2 - r!.netM2).toBeCloseTo(2, 6);
    expect(roofTakeoff(p).faces[0]!.thickMm).toBeCloseTo(200 / Math.cos(45 * RAD), 3);
  });
  it('bez sklonu a po posunu stěn hlásí, co chybí', () => {
    add(0, { pitchDeg: null });
    expect(roofTakeoff(p).issues).toMatchObject([{ code: 'noPitch' }]);
    const node = Object.values(p.wallNodes)[0]!;
    p = { ...p, wallNodes: { ...p.wallNodes, [node.id]: { ...node, x: node.x - 700 } } };
    expect(roofTakeoff(p).issues.map((i) => i.code)).toContain('outline');
    run(removeRoof({ id: p.roofs![0]!.id }));
    expect(p.roofs).toBeUndefined();
  });
});

describe('dům do L', () => {
  // křídlo 12 × 8 m a k němu 6 × 5 m
  beforeEach(() =>
    house([
      [150, 150],
      [11_850, 150],
      [11_850, 7850],
      [5850, 7850],
      [5850, 12_850],
      [150, 12_850],
    ]),
  );
  it('nabídne obdélníky a po použití prvního jen zbytek', () => {
    const sites = roofSites(p, p.floorOrder[0]!);
    expect(sites.map((s) => [s.whole, s.widthMm * s.depthMm])).toMatchObject([
      [true, expect.any(Number)],
      [false, 96e6],
      [false, 78e6],
    ]);
    add(1, {});
    const rest = roofSites(p, p.floorOrder[0]!);
    expect(rest).toHaveLength(1);
    expect(rest[0]!.widthMm * rest[0]!.depthMm).toBeCloseTo(30e6, -3);
  });
  it('sedlo napojené na sedlo dá dvě úžlabí a nic nepočítá dvakrát', () => {
    const main = roofSites(p, p.floorOrder[0]!)[1]!.outline;
    const eave = (o: { x: number; y: number }[], along: 'x' | 'y') =>
      o.findIndex((q, i) => Math.abs(q[along] - o[(i + 1) % o.length]![along]) > 1);
    add(1, { eaveSide: eave(main, 'x') });
    const wing = roofSites(p, p.floorOrder[0]!)[0]!.outline;
    add(0, { eaveSide: eave(wing, 'y'), name: 'Křídlo' });
    const { roofs, faces, issues } = roofTakeoff(p);
    expect(issues).toEqual([]);
    const plan = 12 * 8 + 6 * 5;
    expect(roofs[0]!.areaM2 + roofs[1]!.areaM2).toBeCloseTo(plan / Math.cos(45 * RAD), 2);
    const sum = (k: 'valley' | 'ridge' | 'hip') => roofs.reduce((s, r) => s + r.edges[k], 0);
    // úžlabí od rohu křídla k hřebeni křídla: půdorysně 3 × 3 m, výška 3 m
    expect(sum('valley')).toBeCloseTo(2 * Math.hypot(3, 3, 3), 2);
    expect(roofs[0]!.edges.valley).toBe(0);
    expect(sum('ridge')).toBeCloseTo(12 + 5 + 3, 2);
    expect(sum('hip')).toBeCloseTo(0, 2);
    expect(roofs[1]!.edges.gable).toBeCloseTo(0.5 * 6 * 3, 1);
    expect(faces.length).toBeGreaterThan(3);
  });
  it('valbu nad celým L odmítne, plochou počítá', () => {
    add(0, { kind: 'hip' });
    expect(roofTakeoff(p).issues).toMatchObject([{ code: 'notRect' }]);
    run(saveRoof({ id: p.roofs![0]!.id, kind: 'flat' }));
    expect(roofTakeoff(p).roofs[0]!.areaM2).toBeCloseTo(126, 3);
  });
});
