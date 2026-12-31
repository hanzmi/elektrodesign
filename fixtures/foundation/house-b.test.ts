import {
  type Command,
  type Id,
  type Project,
  applyPatches,
  createSeededIdGenerator,
  execute,
  saveMeshLayer,
  setEarthJoint,
  setFoundation,
} from '../../packages/core/src/index';
import {
  assemblyParts,
  assemblyStamp,
  earthLeads,
  earthingCut,
  foundationReport,
  proposeEarthCut,
} from '../../packages/electrical/src/index';
import {
  applyEarthCut,
  blockLayout,
  foundationMeshes,
  foundationOrders,
  foundationRebar,
  foundationTakeoff,
  proposeLayer,
} from '../../packages/geometry/src/index';
import { loadEdc, saveEdc } from '../../packages/io/src/index';
import { describe, expect, it } from 'vitest';
import { FEZN } from './house-a';
import { SLAB, buildHouseB } from './house-b';

const p = buildHouseB();
const ids = createSeededIdGenerator(5);
const step = (q: Project, c: Command) => execute(q, c, { ids, actor: 'user' });
/** Obsah mnohoúhelníku v m², spočítaný nezávisle na aplikaci. */
const shoelace = (list: readonly (readonly [number, number])[]) =>
  Math.abs(
    list.reduce((n, [x, y], i) => {
      const [u, v] = list[(i + 1) % list.length]!;
      return n + x * v - u * y;
    }, 0),
  ) / 2e6;
const stamps = (q: Project) =>
  new Map(
    assemblyParts(q, { groups: null, stage: null }, (k) => k).map((x) => [x.id, assemblyStamp(x)]),
  );

describe('dům B (#298)', () => {
  it('pasy: plocha bez dvojího započtení rohu a obou napojení do T', () => {
    const strips = foundationTakeoff(p).strips;
    const ring = 12 + 6 + Math.hypot(3, 3) + 9 + 9;
    // obvod × šířka, střední pas a garáž jen mezi líci hlavního pasu
    const hand = ring * 0.6 + (9 - 0.6) * 0.4 + (6 - 0.3) * 0.6 + 5 * 0.6 + (6 - 0.3) * 0.6;
    expect(strips[0]!.axisM).toBeCloseTo(ring, 9);
    expect(strips.reduce((n, x) => n + x.areaM2, 0)).toBeCloseTo(hand, 6);
    // zadní stěna garáže je o 200 mm hlubší
    const back = strips[2]!.runs[2]!;
    expect(back.volumeM3).toBeCloseTo((6 - 0.3) * 0.6 * 0.8, 6);
    expect(back.bottomMm - strips[2]!.runs[1]!.bottomMm).toBe(-200);
    // čtvrtina rohu 0,3 × 0,3 m patří ke garáži, proto ji počítá s její výškou
    expect(strips[0]!.concreteM3).toBeCloseTo((ring * 0.6 - 0.09) * 0.8, 6);
  });
  it('deska a štěrk odpovídají ručnímu výpočtu', () => {
    const t = foundationTakeoff(p);
    const gross = shoelace(SLAB.map(({ x, y }) => [x, y] as const));
    expect(t.slab!.concreteM3).toBeCloseTo((gross - 0.6 * 0.4) * 0.15, 6);
    const sum = 18_212 - 300 * Math.SQRT2;
    const inner = shoelace([
      ...([
        [150, 150],
        [17_850, 150],
        [17_850, 4850],
        [11_850, 4850],
      ] as const),
      ...([
        [11_850, sum - 11_850],
        [sum - 8850, 8850],
        [150, 8850],
      ] as const),
    ]);
    // stěny z tvárnic pod deskou: střední 8,7 m a mezi domem a garáží 4,7 m
    const net = inner - 0.24 - (8.7 + 4.7) * 0.3;
    expect(t.layers.map((x) => x.volumeM3)).toEqual([
      expect.closeTo(net * 0.15, 3),
      expect.closeTo(net * 0.05, 3),
    ]);
  });
  it('betonáže se dělí na dvě etapy a desku, součet je ve výkazu', () => {
    const { parts } = foundationOrders(p);
    expect(parts.map((x) => [x.kind, x.stage])).toEqual([
      ['strip', 1],
      ['strip', 1],
      ['strip', 2],
      ['blocks', 1],
      ['blocks', 2],
      ['slab', null],
    ]);
    const concrete = foundationReport(p).rows.filter(
      ({ line: { spec } }) => spec.group === 'foundation' && spec.kind === 'concrete',
    );
    expect(concrete.reduce((n, x) => n + x.line.qty, 0)).toBeCloseTo(
      parts.reduce((n, x) => n + x.volumeM3!, 0),
      2,
    );
  });
  it('šikmý roh bednění zůstane nevyřešený, dokud nemá vlastní detail', () => {
    const { issues, pieces } = blockLayout(p);
    expect(issues.map((x) => x.code)).toEqual(['angle', 'angle']);
    expect(pieces.some((x) => x.cut)).toBe(true);
    const row = foundationReport(p).rows.find((x) => x.line.key.includes('blocks'))!;
    expect(row.gaps).toContain('laying');
  });
  it('dvě vrstvy sítě různým směrem spotřebují tři zbytky jen jednou', () => {
    const meshes = foundationMeshes(p);
    expect(meshes.map((x) => [x.layer.angleDeg, x.done])).toEqual([
      [0, true],
      [90, true],
    ]);
    expect(meshes.reduce((n, x) => n + x.check!.stock, 0)).toBe(3);
    const row = foundationReport(p).rows.find((x) => x.line.key.includes('KARI'))!;
    expect(row.cost.buyQty).toBe(meshes.reduce((n, x) => n + x.check!.sheets, 0));
  });
  it('pruty a zemnič jsou bez nálezu, vývod hlásí průchod sítí', () => {
    expect(foundationRebar(p).issues).toEqual([]);
    const ring = 36 + Math.hypot(3, 3);
    // obvod, tři přesahy po 0,2 m a svislý vývod 1,4 m ze stejných rolí
    expect(earthingCut(p, FEZN).totals.usedMm).toBeCloseTo((ring + 0.6 + 1.4) * 1000, 3);
    expect(earthLeads(p)).toMatchObject([{ issues: [], meetsMesh: true }]);
  });
  it('uložení a otevření zachová data i výkaz', () => {
    const { project } = loadEdc(saveEdc(p, { assets: {} }));
    expect(project).toEqual(p);
    expect(foundationReport(project)).toEqual(foundationReport(p));
  });

  describe('změna jedné kóty', () => {
    const [low, top] = p.foundation!.meshes;
    const spot = Object.keys(p.earthwork!.joints)[0] as Id;
    let locked = step(
      p,
      saveMeshLayer({ id: low!.id, pieces: low!.pieces.map((x, i) => ({ ...x, locked: !i })) }),
    ).state;
    locked = step(locked, setEarthJoint({ nodeId: spot, lock: true })).state;
    // garáž o 500 mm delší
    const wider = SLAB.map((v) => (v.x === 18_150 ? { ...v, x: 18_650 } : v));
    const change = step(locked, setFoundation({ outline: { kind: 'own', polygons: [wider] } }));
    const next = change.state;

    it('zneplatní jen plány, kterých se týká', () => {
      const [a, b] = foundationMeshes(next);
      expect(a!.done).toBe(false);
      expect(a!.check!.issues.map((x) => x.code)).toContain('missing');
      // horní vrstva má vlastní plochu do 18 m
      expect(b!.done).toBe(true);
      const [before, after] = [stamps(locked), stamps(next)];
      const changed = [...before].filter(([k, v]) => after.get(k) !== v).map(([k]) => k);
      // výkres horní vrstvy se změní jen o okraj desky, díly zůstanou platné
      expect(changed.sort()).toEqual(
        [
          ...['layer-1', 'layer-2', 'slab'],
          ...[`mesh-${low!.id}`, `mesh-cuts-${low!.id}`, `mesh-${top!.id}`],
        ].sort(),
      );
      const sheet = foundationReport(next).rows.find((x) => x.line.key.includes('KARI'))!;
      expect(sheet.gaps).toContain('meshPlan');
    });
    it('nový návrh nechá zamčený díl i spoj na místě', () => {
      const v = proposeLayer(next, low!.id).variants[0]!;
      expect(v.check.issues).toEqual([]);
      const laid = step(next, saveMeshLayer({ id: low!.id, pieces: v.pieces })).state;
      const first = locked.foundation!.meshes[0]!.pieces[0]!;
      expect(laid.foundation!.meshes[0]!.pieces.find((x) => x.locked)).toEqual({
        ...first,
        id: expect.any(String),
      });
      expect(laid.foundation!.meshes[1]).toEqual(top);

      const cut = proposeEarthCut(laid, FEZN).variants[0]!;
      const again = step(
        laid,
        applyEarthCut({ material: FEZN, joints: cut.joints, goal: cut.goals[0]! }),
      ).state;
      // spoj zůstal a přesah nese díl na stejné straně, i když úsek dostal po novém dělení jiné ID
      const side = (q: Project) => {
        const e = q.routeEdges[q.earthwork!.joints[spot]!.over!]!;
        const [a, b] = [q.routeNodes[spot]!, q.routeNodes[e.a === spot ? e.b : e.a]!];
        return Math.atan2(b.y - a.y, b.x - a.x);
      };
      expect(again.earthwork!.joints[spot]).toMatchObject({ split: true });
      expect(again.earthwork!.joints[spot]!.auto).toBeUndefined();
      expect(side(again)).toBeCloseTo(side(locked), 6);
      expect(again.routeNodes[spot]).toEqual(locked.routeNodes[spot]);
    });
    it('Zpět vrátí předchozí stav i výkaz', () => {
      const back = applyPatches(next, change.inversePatches);
      expect(back).toEqual(locked);
      expect(foundationReport(back)).toEqual(foundationReport(locked));
    });
  });
});
