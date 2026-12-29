import { setBusTopology } from '../wiring-commands';
import { build, fixture } from '../../../../fixtures/m4/house';
import { penetrationCounts } from './penetrations';
import { chaseLengths } from './chases';
import { avoidLintels, joinFrame, wallElevation, elevationWiring } from '@ed/geometry';
import { outsideIntervals, sleeveSegments } from './protection';
import { saveProtection, updateDevice, updateWall, wallRiser } from '@ed/geometry';
import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  setConduitLayers,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import {
  addRoutePath,
  addOpening,
  addWalls,
  moveDevice,
  placeDevice,
  removeRouteEdge,
  resolveDevice,
  snapToWallFace,
  updateRouteEdge,
} from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import {
  setCableBends,
  setCableEntry,
  setCableFree,
  setCableLocked,
  setCableReserves,
  setCableRoutes,
} from '../cable-commands';
import { connectDevice } from '../connection-commands';
import { billOfMaterials } from '../bom';
import { setRuleOverride } from '../wiring-commands';
import {
  routingHeight,
  busLineLengths,
  cableTable,
  edgeOccupancy,
  overfullEdges,
  defaultCableType,
  inVerticalZone,
  routeAll,
  routeCable,
  routingWeights,
  wallZoneBands,
} from './index';

/** Násobek časových limitů (pod měřením pokrytí je kód pomalejší, viz vitest.config.ts). */
const PERF = Number(process.env['ED_PERF_SCALE'] ?? '1');

const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (code: string): CatalogItem | null => byCode.get(code) ?? null;
const profile = loadBuiltinProfile('CZ-2026-12');
const opts = { itemOf, profile };

type Setup = ReturnType<typeof build>;
const power = (s: Setup, k: string) =>
  routeAll(s.p, opts).find((c) => c.deviceId === s.k(k) && c.kind === 'power')!;
const bus = (s: Setup, k: string) =>
  routeAll(s.p, opts).find((c) => c.deviceId === s.k(k) && c.kind === 'bus')!;

describe('automatické vedení kabelů (M4 C4, C5)', () => {
  it('každé připojení je silový kabel, sběrnice řetěz od rozvaděče (nejbližší soused)', () => {
    const s = build();
    const all = routeAll(s.p, opts);
    expect(all.filter((c) => c.kind === 'power')).toHaveLength(6);
    expect(all.filter((c) => c.kind === 'bus')).toHaveLength(2);
    expect(bus(s, 'B1').toDeviceId).toBe(s.k('RP'));
    expect(bus(s, 'B2').toDeviceId).toBe(s.k('B1'));
    expect(power(s, 'S2').toDeviceId).toBe(s.k('S1'));
    expect(power(s, 'S1')).toMatchObject({ toDeviceId: s.k('RP'), toPanel: true });
  });

  it.each(Object.entries(fixture.expected))(
    'kabel %s: cesta, svislé úseky a délka podle ručního výpočtu',
    (name, exp) => {
      const s = build();
      const c = name.startsWith('B') ? bus(s, name) : power(s, name);
      expect(c.toDeviceId).toBe(s.k(exp.to));
      expect(c.status).toBe('route');
      expect(Math.round(c.pathMm)).toBe(exp.pathMm);
      expect(Math.round(c.stubMm)).toBe(exp.stubMm);
      expect(Math.round(c.lengthMm!)).toBe(exp.lengthMm);
    },
  );

  it('typ kabelu z katalogu: silový z vývodu prvku, sběrnice KNX', () => {
    const s = build();
    expect(power(s, 'S1').cableType).toBe('CYKY-J 3×2,5');
    expect(power(s, 'L1').cableType).toBe('CYKY-J 3×1,5');
    expect(bus(s, 'B2').cableType).toBe('EIB-YStY 2×2×0,8 Eca (4 kV)');
  });

  it('kabel přes stoupačku vede přes obě podlaží; body cesty nesou podlaží', () => {
    const s = build();
    const c = power(s, 'S4');
    const floors = new Set(c.points.map((pt) => pt.floorId));
    expect(floors).toEqual(new Set([s.floorOf(0), s.floorOf(1)]));
    expect(c.edgeIds).toContain(
      Object.values(s.p.routeEdges).find((e) => e.laying === 'riser')!.id,
    );
  });

  it('rezervy: krabice na každém konci u prvku, rozvaděč u kabelu do rozvaděče', () => {
    const s = build();
    s.run(setCableReserves({ boxMm: 300, panelMm: 1000 }));
    expect(Math.round(power(s, 'S1').lengthMm!)).toBe(3800 + 300 + 1000);
    expect(Math.round(power(s, 'S2').lengthMm!)).toBe(10600 + 2 * 300);
    expect(power(s, 'S1').reserveMm).toBe(1300);
  });

  it('bez rezerv je nález „rezervy nezadané“, délka bez nich', () => {
    const s = build();
    expect(power(s, 'S1').findings).toContain('reservesMissing');
  });

  it('bez trasy přes podlaží (smazaná stoupačka) kabel nemá délku a hlásí to', () => {
    const s = build();
    const riser = Object.values(s.p.routeEdges).find((e) => e.laying === 'riser')!;
    s.run(removeRouteEdge({ id: riser.id }));
    const c = power(s, 'S4');
    expect(c.status).toBe('noRoute');
    expect(c.lengthMm).toBeNull();
    expect(c.findings).toContain('noRoute');
  });

  it('volné vedení: přímá čára s délkou a upozorněním', () => {
    const s = build();
    s.run(setCableFree({ deviceId: s.k('S3'), kind: 'power', free: true }));
    const c = power(s, 'S3');
    expect(c.status).toBe('free');
    expect(c.findings).toContain('free');
    // S3 (4500,100) h300 → S2 (1500,3900) h300: přímo vodorovně
    expect(Math.round(c.lengthMm!)).toBe(Math.round(Math.hypot(3000, 3800)));
  });

  it('zalomený vodič vede přes body zalomení; délka po lomené čáře (M4b)', () => {
    const s = build();
    s.run(
      setCableBends({
        deviceId: s.k('S3'),
        kind: 'power',
        bends: [
          { x: 4500, y: 3900 },
          { x: 3000, y: 3900 },
        ],
      }),
    );
    const c = power(s, 'S3');
    expect(c.status).toBe('free');
    expect(c.findings).toContain('free');
    expect(c.points.map((pt) => [pt.x, pt.y])).toEqual([
      [4500, 100],
      [4500, 3900],
      [3000, 3900],
      [1500, 3900],
    ]);
    // S3 (4500,100) → (4500,3900) → (3000,3900) → S2 (1500,3900)
    expect(Math.round(c.pathMm)).toBe(3800 + 1500 + 1500);
    s.run(setCableFree({ deviceId: s.k('S3'), kind: 'power', free: false }));
    expect(power(s, 'S3').status).toBe('route');
  });

  it('zvolená trasa: kabel jí vede, i když je to oklika (ruční úprava vedení, C7)', () => {
    const s = build();
    const base = power(s, 'S1');
    // T3: odbočka pod stropem z rohu C (100, 3900) do místnosti
    s.run(
      addRoutePath({
        floorId: s.floorOf(0),
        laying: 'ceilingConduit',
        zMm: 2300,
        points: [{ nodeId: s.nodeAt(0, 100, 3900) }, { x: 1500, y: 2000 }],
      }),
    );
    const t3 = Object.values(s.p.routes).find((r) => r.label === 'T3')!;
    const t3Edges = Object.values(s.p.routeEdges)
      .filter((e) => e.routeId === t3.id)
      .map((e) => e.id);
    expect(power(s, 'S1').edgeIds.some((e) => t3Edges.includes(e))).toBe(false);
    s.run(setCableRoutes({ deviceId: s.k('S1'), kind: 'power', viaRoutes: [t3.id] }));
    const via = power(s, 'S1');
    expect(via.status).toBe('route');
    expect(via.edgeIds.some((e) => t3Edges.includes(e))).toBe(true);
    expect(via.lengthMm!).toBeGreaterThan(base.lengthMm! + 1000);
    // body cesty navazují (žádný skok mimo trasu)
    expect(via.points[0]).toMatchObject({ x: base.points[0]!.x, y: base.points[0]!.y });

    // smazáním trasy zmizí i volba u kabelu a vedení je zase automatické
    for (const e of t3Edges) s.run(removeRouteEdge({ id: e }));
    expect(s.p.routes[t3.id]).toBeUndefined();
    expect(Object.values(s.p.cables)).toHaveLength(0);
    expect(power(s, 'S1')).toEqual(base);
  });

  it('zvolená trasa, na kterou se kabel nedostane: kabel nemá trasu a hlásí to', () => {
    const s = build();
    // samostatná trasa v 2. podlaží bez spojení se zbytkem
    s.run(
      addRoutePath({
        floorId: s.floorOf(1),
        laying: 'floorConduit',
        zMm: 0,
        points: [
          { x: 1000, y: 2000 },
          { x: 2000, y: 2000 },
        ],
      }),
    );
    const iso = Object.values(s.p.routes).find((r) => r.label === 'T3')!;
    s.run(setCableRoutes({ deviceId: s.k('S1'), kind: 'power', viaRoutes: [iso.id] }));
    expect(power(s, 'S1')).toMatchObject({ status: 'noRoute', lengthMm: null });
    expect(power(s, 'S1').findings).toContain('noRoute');
  });

  it('dvě zvolené trasy v pořadí: kabel projde obě; jedna trasa = žádná oklika', () => {
    const s = build();
    const label = (l: string) => Object.values(s.p.routes).find((r) => r.label === l)!.id;
    const base = power(s, 'S4');
    // S4 v 2. podlaží vede přes T2, stoupačku S1 a T1 – zvolené trasy cestu nezmění
    s.run(
      setCableRoutes({
        deviceId: s.k('S4'),
        kind: 'power',
        viaRoutes: [label('T2'), label('S1'), label('T1')],
      }),
    );
    expect(power(s, 'S4').edgeIds).toEqual(base.edgeIds);
    expect(power(s, 'S4').lengthMm).toBe(base.lengthMm);
  });

  it('posun prvku přepočítá jeho kabel; ostatní kabely se nezmění', () => {
    const s = build();
    const before = routeAll(s.p, opts);
    const d = s.p.devices[s.k('S1')]!;
    if (d.placement.kind !== 'wall') throw new Error('S1 má být na stěně');
    s.run(
      moveDevice({ id: d.id, placement: { ...d.placement, offsetMm: d.placement.offsetMm + 500 } }),
    );
    const after = routeAll(s.p, opts);
    const changed = after.filter((c, i) => JSON.stringify(c) !== JSON.stringify(before[i]));
    expect(changed.map((c) => c.deviceId).sort()).toEqual([s.k('S1'), s.k('S2')].sort());
  });
});

describe('zamčený kabel (M4 C7, povinný test)', () => {
  it('zamčený kabel zůstane po jakémkoli přepočtu bajtově stejný', () => {
    const s = build();
    const live = routeCable(s.p, opts, s.k('S2'), 'power')!;
    s.run(
      setCableLocked({
        deviceId: s.k('S2'),
        kind: 'power',
        locked: true,
        frozen: { points: live.points, edgeIds: live.edgeIds, lengthMm: live.pathMm + live.stubMm },
      }),
    );
    const snapshot = JSON.stringify(Object.values(s.p.cables));
    const routed = JSON.stringify(power(s, 'S2'));
    // změna tras, posun prvku, smazání hrany, kterou kabel používá
    const d = s.p.devices[s.k('S2')]!;
    if (d.placement.kind !== 'wall') throw new Error('S2 má být na stěně');
    s.run(
      moveDevice({ id: d.id, placement: { ...d.placement, offsetMm: d.placement.offsetMm + 700 } }),
    );
    s.run(
      addRoutePath({
        floorId: s.floorOf(0),
        laying: 'ceilingConduit',
        zMm: 2600,
        points: [
          { x: 1500, y: 3900 },
          { x: 1500, y: 100 },
        ],
      }),
    );
    expect(JSON.stringify(Object.values(s.p.cables))).toBe(snapshot);
    const again = power(s, 'S2');
    expect(again.status).toBe('frozen');
    expect(JSON.stringify({ ...again, findings: [] })).toBe(
      JSON.stringify({ ...JSON.parse(routed), findings: [] }),
    );
    // smazaná hrana: cesta zůstane, jen nález
    s.run(removeRouteEdge({ id: live.edgeIds[0]! }));
    expect(JSON.stringify(Object.values(s.p.cables))).toBe(snapshot);
    expect(power(s, 'S2').findings).toContain('frozenEdgeMissing');
    expect(power(s, 'S2').points).toEqual(live.points);
  });
});

describe('determinismus a výkon (M4 C12)', () => {
  it('stejná data dávají stejné cesty', () => {
    expect(JSON.stringify(routeAll(build().p, opts))).toBe(
      JSON.stringify(routeAll(build().p, opts)),
    );
  });

  it('podlaží se 300 prvky do 2 s, jeden kabel do 200 ms', () => {
    const s = build();
    const floorId = s.floorOf(0);
    // mřížka tras pod stropem 13 × 9 a 300 zásuvek v řetězech po 10 od FA1
    const xs = Array.from({ length: 13 }, (_, i) => 200 + i * 450);
    const ys = Array.from({ length: 9 }, (_, i) => 200 + i * 450);
    for (const y of ys)
      s.run(
        addRoutePath({
          floorId,
          laying: 'ceilingConduit',
          zMm: 2600,
          points: xs.map((x) => ({ x, y })),
        }),
      );
    for (const x of xs)
      s.run(
        addRoutePath({
          floorId,
          laying: 'ceilingConduit',
          zMm: 2600,
          points: ys.map((y) => ({ x, y })),
        }),
      );
    let prev: Id | null = null;
    for (let i = 0; i < 300; i++) {
      const id = `01KBM9Z0${String(i).padStart(4, '0')}000000000000000`.slice(0, 26) as Id;
      s.run(
        placeDevice({
          id,
          floorId,
          catalogCode: 'GEN-ZAS-1',
          placement: {
            kind: 'free',
            x: 300 + ((i * 197) % 5400),
            y: 300 + ((i * 131) % 3400),
            rotationDeg: 0,
          },
          mounting: 'floor',
          heightMm: 0,
        }),
      );
      s.run(
        connectDevice({
          deviceId: id,
          to:
            i % 10 === 0 || !prev
              ? { kind: 'panelDevice', panelDeviceId: s.k('FA1'), channel: 1 }
              : { kind: 'device', deviceId: prev },
        }),
      );
      prev = id;
    }
    const t0 = performance.now();
    const all = routeAll(s.p, opts);
    const t1 = performance.now();
    expect(all.length).toBeGreaterThan(300);
    expect(t1 - t0).toBeLessThan(2000 * PERF);
    const d = s.p.devices[prev!]!;
    if (d.placement.kind !== 'free') throw new Error('volně');
    s.run(moveDevice({ id: d.id, placement: { ...d.placement, x: d.placement.x + 300 } }));
    const t2 = performance.now();
    routeCable(s.p, opts, prev!, 'power');
    expect(performance.now() - t2).toBeLessThan(200 * PERF);
  });
});

describe('kabelová tabulka a soupis (M4 C10)', () => {
  it('řádky s označením, od–do, typem a délkou; součet podle typu sedí se soupisem', () => {
    const s = build();
    s.run(setCableReserves({ boxMm: 300, panelMm: 1000 }));
    const table = cableTable(s.p, opts);
    const s1 = table.rows.find((r) => r.deviceId === s.k('S1'))!;
    expect(s1).toMatchObject({ id: 'RP/FA1.1', cableType: 'CYKY-J 3×2,5', circuit: 'RP/FA1' });
    expect(s1.lengthMm).toBe(5100);
    const b2 = table.rows.find((r) => r.deviceId === s.k('B2'))!;
    expect(b2.id).toBe('KNX 1.1.2');
    // trasy po cestě: S4 ve 2. podlaží jde T2 → stoupačka S1 → T1
    expect(table.rows.find((r) => r.deviceId === s.k('S4'))!.routes).toEqual(['T2', 'S1', 'T1']);
    const sum = table.rows
      .filter((r) => r.cableType === 'CYKY-J 3×2,5')
      .reduce((a, r) => a + (r.lengthMm ?? 0), 0);
    expect(table.totals.find((t) => t.cableType === 'CYKY-J 3×2,5')!.lengthMm).toBe(sum);
    const bom = billOfMaterials(s.p, DEFAULT_CATALOG_CZ, undefined, table);
    expect(bom.cables).toEqual(table.totals);
  });
});

describe('kapacita tras (M4b C8)', () => {
  it('obsazenost hran a nález přeplnění u kabelů, které přeplněnou hranou vedou', () => {
    const s = build();
    const all = routeAll(s.p, opts);
    const occ = edgeOccupancy(all);
    // nejvytíženější hrana
    const [edgeId, used] = [...occ].sort((a, b) => b[1] - a[1])[0]!;
    expect(used).toBeGreaterThan(1);
    expect(overfullEdges(s.p, all).size).toBe(0);
    expect(cableTable(s.p, opts).rows.some((r) => r.findings.includes('overfull'))).toBe(false);

    s.run(updateRouteEdge({ id: edgeId, maxCables: used - 1 }));
    expect([...overfullEdges(s.p, routeAll(s.p, opts))]).toEqual([edgeId]);
    const rows = cableTable(s.p, opts).rows;
    const through = all.filter((c) => c.edgeIds.includes(edgeId)).map((c) => c.deviceId);
    expect(
      [
        ...new Set(rows.filter((r) => r.findings.includes('overfull')).map((r) => r.deviceId)),
      ].sort(),
    ).toEqual([...new Set(through)].sort());
    // přesně na kapacitě je v pořádku
    s.run(updateRouteEdge({ id: edgeId, maxCables: used }));
    expect(overfullEdges(s.p, routeAll(s.p, opts)).size).toBe(0);
  });
});

describe('instalační zóny (M4 C3)', () => {
  it('bez hodnot z normy žádné pásy; se zadanými parametry pásy u rohů a otvorů', () => {
    const s = build();
    const wall = Object.values(s.p.walls).find((w) => w.floorId === s.floorOf(0))!;
    expect(wallZoneBands(s.p, wall.id, profile, {})).toBeNull();
    const overrides = {
      'ZONE.WALL': {
        topFromCeilingMm: 150,
        topWidthMm: 300,
        bottomFromFloorMm: 150,
        bottomWidthMm: 300,
        verticalFromEdgeMm: 100,
        verticalWidthMm: 200,
      },
    };
    const bands = wallZoneBands(s.p, wall.id, profile, overrides)!;
    expect(bands.horizontal).toEqual([
      { zFrom: 2600 - 150 - 300, zTo: 2600 - 150 },
      { zFrom: 150, zTo: 450 },
    ]);
    expect(bands.vertical[0]).toEqual({ sFrom: 100, sTo: 300 });
  });

  it('pásy u otvoru, oříznutí na délku stěny a test polohy svislého úseku', () => {
    const s = build();
    const wallLen = (id: Id) => {
      const w = s.p.walls[id]!;
      const a = s.p.wallNodes[w.startNode]!;
      const b = s.p.wallNodes[w.endNode]!;
      return Math.hypot(b.x - a.x, b.y - a.y);
    };
    const wall = Object.values(s.p.walls)
      .filter((w) => w.floorId === s.floorOf(0))
      .find((w) => wallLen(w.id) > 3000)!;
    const len = wallLen(wall.id);
    s.run(addOpening({ wallId: wall.id, kind: 'window', offsetMm: len / 2, widthMm: 1000 }));
    const zone = {
      topFromCeilingMm: 150,
      topWidthMm: 300,
      bottomFromFloorMm: 150,
      bottomWidthMm: 300,
      verticalFromEdgeMm: 100,
      verticalWidthMm: 200,
    };
    const bands = wallZoneBands(s.p, wall.id, profile, { 'ZONE.WALL': zone })!;
    const l = len / 2 - 500;
    const r = len / 2 + 500;
    expect(bands.vertical).toContainEqual({ sFrom: l - 300, sTo: l - 100 });
    expect(bands.vertical).toContainEqual({ sFrom: r + 100, sTo: r + 300 });
    expect(inVerticalZone(bands, l - 200)).toBe(true);
    expect(inVerticalZone(bands, len / 2)).toBe(false);
    expect(inVerticalZone(null, 0)).toBe(true);
    // pás, který by přesahoval konec stěny, se ořízne; prázdný se vynechá
    const wide = wallZoneBands(s.p, wall.id, profile, {
      'ZONE.WALL': { ...zone, verticalFromEdgeMm: len },
    })!;
    for (const v of wide.vertical) {
      expect(v.sFrom).toBeGreaterThanOrEqual(0);
      expect(v.sTo).toBeLessThanOrEqual(len);
      expect(v.sTo).toBeGreaterThan(v.sFrom);
    }
    expect(wallZoneBands(s.p, 'nope' as Id, profile, { 'ZONE.WALL': zone })).toBeNull();
  });
});

describe('výchozí kabel a váhy', () => {
  const item = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code)!;
  it('kabel podle přípojného místa, jinak výchozí kabel položky', () => {
    expect(defaultCableType(null, 'power')).toBeNull();
    const powered = DEFAULT_CATALOG_CZ.items.find((i) =>
      i.ports.some((x) => x.type === 'power' && x.cableTypes[0]),
    )!;
    expect(defaultCableType(item(powered.code), 'power')).toBe(
      powered.ports.find((x) => x.type === 'power')!.cableTypes[0],
    );
    // silový prvek bez sběrnice nemá kabel sběrnice
    const powerOnly = DEFAULT_CATALOG_CZ.items.find(
      (i) => i.ports.some((x) => x.type === 'power') && !i.ports.some((x) => x.type === 'knx'),
    )!;
    expect(defaultCableType(powerOnly, 'bus')).toBeNull();
    const noPorts: CatalogItem = { ...powerOnly, ports: [] };
    expect(defaultCableType(noPorts, 'power')).toBe(powerOnly.defaultCable);
  });

  it('váhy z projektu přepíší výchozí hodnoty', () => {
    const p = createProject({ name: 'w' }, createSeededIdGenerator(1));
    const base = routingWeights(p);
    const w = routingWeights({
      ...p,
      routingWeights: { 'laying.tray': 9, wallCrossingMm: 1234, occupancyPct: 0.5 },
    });
    expect(w.laying.tray).toBe(9);
    expect(w.wallCrossingMm).toBe(1234);
    expect(w.occupancyPct).toBe(0.5);
    expect(w.outsideZoneFactor).toBe(base.outsideZoneFactor);
  });
});

describe('délky linie KNX TP1 (M4b C11)', () => {
  it('celková délka, od zdroje k nejvzdálenějšímu a mezi zařízeními po řetězu', () => {
    const s = build();
    const [r] = busLineLengths(s.p, opts);
    const b1 = bus(s, 'B1').lengthMm!;
    const b2 = bus(s, 'B2').lengthMm!;
    expect(r).toMatchObject({
      totalMm: b1 + b2,
      supplyMaxMm: b1 + b2,
      deviceMaxMm: b2,
      unrouted: 0,
      limits: { segmentMaxM: 1000, supplyToDeviceMaxM: 350, deviceToDeviceMaxM: 700 },
      issues: [],
    });
  });

  it('překročené limity z přepisu parametrů jsou nálezy', () => {
    const s = build();
    s.run(setRuleOverride({ ruleId: 'KNX.TP1_LENGTHS', key: 'segmentMaxM', value: 0.001 }));
    s.run(setRuleOverride({ ruleId: 'KNX.TP1_LENGTHS', key: 'supplyToDeviceMaxM', value: 0.001 }));
    s.run(setRuleOverride({ ruleId: 'KNX.TP1_LENGTHS', key: 'deviceToDeviceMaxM', value: 0.001 }));
    expect(busLineLengths(s.p, opts)[0]!.issues).toEqual([
      'segmentTooLong',
      'supplyTooFar',
      'devicesTooFar',
    ]);
  });

  it('kabel bez trasy: délka neznámá, počítá se ze známých', () => {
    const s = build();
    s.run(
      addRoutePath({
        floorId: s.floorOf(1),
        laying: 'floorConduit',
        zMm: 0,
        points: [
          { x: 1000, y: 2000 },
          { x: 2000, y: 2000 },
        ],
      }),
    );
    const iso = Object.values(s.p.routes).find((r) => r.label === 'T3')!;
    s.run(setCableRoutes({ deviceId: s.k('B2'), kind: 'bus', viaRoutes: [iso.id] }));
    expect(bus(s, 'B2').lengthMm).toBeNull();
    const r = busLineLengths(s.p, opts)[0]!;
    expect(r).toMatchObject({ unrouted: 1, totalMm: bus(s, 'B1').lengthMm, deviceMaxMm: null });
    expect(r.issues).toEqual(['lengthUnknown']);
  });
});

it('rozpozná vodorovnou drážku mimo pás a respektuje hranice pásu', () => {
  const { p } = build();
  const check = (topFromCeilingMm: number) =>
    routeAll(
      {
        ...p,
        rulesOverrides: {
          'ZONE.WALL': {
            topFromCeilingMm,
            topWidthMm: 100,
            bottomFromFloorMm: 150,
            bottomWidthMm: 300,
            verticalFromEdgeMm: 100,
            verticalWidthMm: 200,
          },
        },
      },
      opts,
    ).some((c) => c.findings.includes('outsideHorizontalZone'));
  expect(check(300)).toBe(false);
  expect(check(301)).toBe(true);
});

it('ochranná zóna blokuje automatické vedení i po předchozím výpočtu', () => {
  const s = build();
  expect(power(s, 'S1').status).toBe('route');
  s.run(
    saveProtection({
      floorId: s.floorOf(0),
      x: -1,
      y: -1,
      widthMm: 7000,
      heightMm: 5000,
      name: 'Zákaz',
    }),
  );
  expect(power(s, 'S1').status).toBe('noRoute');
});

it('omezení KNX nemění trasu silového kabelu', () => {
  const s = build();
  s.run(
    saveProtection({
      floorId: s.floorOf(0),
      x: -1,
      y: -1,
      widthMm: 7000,
      heightMm: 5000,
      name: 'KNX',
      targets: ['bus'],
    }),
  );
  expect(power(s, 'S1').status).toBe('route');
  expect(bus(s, 'B1').status).toBe('noRoute');
});

it('změna napojení přepočítá oba konce kabelů i délky bez změny grafu', () => {
  const s = build();
  for (const laying of ['ceilingConduit', 'floorConduit'] as const) {
    s.run(
      addRoutePath({
        floorId: s.floorOf(0),
        laying,
        zMm: laying === 'floorConduit' ? 0 : 2600,
        points: [
          { x: 500, y: 160 },
          { x: 1600, y: 160 },
        ],
      }),
    );
  }
  const set = (cableEntry: 'floorConduit' | 'ceilingConduit' | null) =>
    s.run(updateDevice({ id: s.k('S1'), cableEntry }));
  set('floorConduit');
  const low = power(s, 'S1');
  expect(low.points[1]?.zMm).toBe(0);
  expect(low.points[1]).toEqual({ ...low.points[0], zMm: 0 });
  expect(low.points[2]?.zMm).toBe(0);
  expect(power(s, 'S2').points.at(-2)?.zMm).toBe(0);
  set('ceilingConduit');
  const high = power(s, 'S1');
  expect(high.points[1]?.zMm).toBe(2600);
  expect(high.lengthMm).not.toBe(low.lengthMm);
  set(null);
  expect(power(s, 'S1').status).toBe('route');
});
it('bez odpovídající trasy nevykáže automatický kabel jako dokončený', () => {
  const s = build();
  s.run(updateDevice({ id: s.k('S1'), cableEntry: 'floorConduit' }));
  expect(power(s, 'S1')).toMatchObject({ status: 'noRoute', lengthMm: null });
});

it('volný kabel respektuje podlahu i strop a zachová půdorysné ohyby', () => {
  const s = build();
  s.run(setCableBends({ deviceId: s.k('S3'), kind: 'power', bends: [{ x: 4500, y: 3900 }] }));
  s.run(updateDevice({ id: s.k('S2'), cableEntry: 'floorConduit' }));
  const low = power(s, 'S3');
  expect(low.points.map((p) => p.zMm)).toEqual([300, 0, 0, 0, 300]);
  expect(low.planPoints).toHaveLength(3);
  expect(low.pathMm).toBe(7400);
  s.run(updateDevice({ id: s.k('S3'), cableEntry: 'ceilingConduit' }));
  const high = power(s, 'S3');
  const h = s.p.floors[s.floorOf(0)]!.clearHeightMm;
  expect(high.points.map((p) => p.zMm)).toEqual([300, h, h, h, 300]);
  expect(high.pathMm).toBe(6800 + 2 * (h - 300));
});

it('skladba posune vedení v obou rovinách a prodlouží oba přívody', () => {
  const s = build(),
    id = s.floorOf(0);
  const h = s.p.floors[id]!.clearHeightMm;
  for (const laying of ['floorConduit', 'ceilingConduit'] as const)
    s.run(
      addRoutePath({
        floorId: id,
        laying,
        zMm: laying === 'floorConduit' ? 0 : h,
        points: [
          { x: 500, y: 160 },
          { x: 1600, y: 160 },
        ],
      }),
    );
  s.run(updateDevice({ id: s.k('S1'), cableEntry: 'floorConduit' }));
  const before = power(s, 'S1');
  s.run(
    setConduitLayers({
      id,
      floor: { thicknessMm: 150, depthMm: 80 },
      ceiling: { thicknessMm: 200, depthMm: 50 },
    }),
  );
  const low = power(s, 'S1');
  expect(low.points[1]?.zMm).toBe(-80);
  expect(low.points[2]?.zMm).toBe(-80);
  expect(low.lengthMm).toBe(before.lengthMm! + 160);
  s.run(updateDevice({ id: s.k('S1'), cableEntry: 'ceilingConduit' }));
  expect(power(s, 'S1').points[1]?.zMm).toBe(h + 50);
  s.run(setCableFree({ deviceId: s.k('S1'), kind: 'power', free: true }));
  expect(power(s, 'S1').points[1]?.zMm).toBe(h + 50);
});

it('kontroluje i mezeru mezi pásy, ale ne vedení mimo stěnu', () => {
  const id = 'wall' as Id;
  const wall = {
    id,
    startNode: id,
    endNode: id,
    a: { x: 0, y: 0 },
    b: { x: 3000, y: 0 },
    thicknessMm: 200,
  };
  const zones = {
    horizontal: [{ zFrom: 150, zTo: 450 }],
    vertical: [
      { sFrom: 100, sTo: 300 },
      { sFrom: 2700, sTo: 2900 },
    ],
  };
  const pt = (x: number, zMm: number, y = 0) => ({ x, y, zMm, floorId: id });
  const check = (a: ReturnType<typeof pt>, b: ReturnType<typeof pt>) =>
    outsideIntervals(a, b, wall, 2600, zones).length > 0;
  const a = pt(600, -80),
    b = pt(600, 800);
  const gaps = outsideIntervals(a, b, wall, 2600, zones);
  const parts = sleeveSegments(a, b, [...gaps, ...gaps]);
  expect(parts).toHaveLength(2);
  expect(parts[0]?.lengthMm).toBeCloseTo(150);
  expect(parts[1]?.lengthMm).toBeCloseTo(350);
  expect(parts[1]?.start.zMm).toBeCloseTo(450);
  expect(check(pt(200, 850), pt(2800, 850))).toBe(true);
  expect(check(pt(2800, 450), pt(200, 450))).toBe(false);
  expect(check(pt(300, 0), pt(300, 2600))).toBe(false);
  expect(check(pt(600, -80), pt(600, 300))).toBe(true);
  expect(check(pt(600, -80), pt(800, -80))).toBe(false);
  expect(check(pt(600, 2600), pt(800, 2600))).toBe(false);
  expect(check(pt(600, 300, 200), pt(600, 900, 200))).toBe(false);
  expect(check(pt(200, 550), pt(400, 350))).toBe(false);
});

it('kontroluje ochranu při volném i zamčeném vedení bez nastavení zón', () => {
  const s = build();
  const deviceId = s.k('S1');
  s.run(updateDevice({ id: deviceId, cableEntry: 'ceilingConduit' }));
  s.run(setCableFree({ deviceId, kind: 'power', free: true }));
  const live = power(s, 'S1');
  expect(live.findings).toContain('legacyProtectionRequired');
  const table = cableTable(s.p, opts);
  const scoped = billOfMaterials(s.p, DEFAULT_CATALOG_CZ, undefined, table, new Set([deviceId]));
  expect(scoped.sleeveMm).toBeGreaterThan(0);
  expect(scoped.sleeveMm).toBe(Math.round(live.sleeves!.reduce((sum, v) => sum + v.lengthMm, 0)));
  s.run(
    setCableLocked({
      deviceId,
      kind: 'power',
      locked: true,
      frozen: { points: live.points, edgeIds: [], lengthMm: live.pathMm },
    }),
  );
  expect(power(s, 'S1').findings).toContain('legacyProtectionRequired');
});

it('rámeček sdílí jeden přívod a vnitřní propoj vede přímo i při volném vedení', () => {
  const s = build(),
    first = s.k('S1'),
    second = s.k('S2');
  const pl = s.p.devices[first]!.placement;
  if (pl.kind !== 'wall') throw Error('wall');
  const wall = s.p.walls[pl.wallId]!;
  s.run(joinFrame({ deviceId: second, targetId: first, index: 1, pitchMm: 71 }));
  const incoming = power(s, 'S1'),
    outgoing = power(s, 'S3');
  expect(outgoing.status).toBe('route');
  expect(outgoing.points.at(-2)).toEqual(incoming.points[0]);
  expect(outgoing.points.at(-3)?.x).toEqual(incoming.points[0]?.x);
  s.run(updateDevice({ id: second, cableEntry: 'floorConduit' }));
  expect(s.p.devices[first]?.cableEntry).toBe('floorConduit');
  for (const deviceId of [first, s.k('S3')])
    s.run(setCableFree({ deviceId, kind: 'power', free: true }));
  expect(power(s, 'S2')).toBeUndefined();
  const feed = power(s, 'S1'),
    other = power(s, 'S3');
  expect(other.points.at(-2)).toEqual(feed.points[0]);
  expect(
    Math.hypot(
      other.points.at(-1)!.x - feed.points[0]!.x,
      other.points.at(-1)!.y - feed.points[0]!.y,
    ),
  ).toBeCloseTo(71);
  const lines = (cables: (typeof feed)[]) =>
    elevationWiring(s.p, wall, pl.side, wallElevation(s.p, wall, pl.side), cables).lines;
  expect(lines([]).filter((l) => l.planned)).toHaveLength(1);
  expect(lines([feed, other]).filter((l) => l.planned)).toHaveLength(0);
});

it('drážkování sjednotí překryvy, oddělí líce a odečte otvor', () => {
  const s = build(),
    floorId = s.floorOf(0);
  const pl = s.p.devices[s.k('S1')]!.placement;
  if (pl.kind !== 'wall') throw Error('wall');
  const wall = s.p.walls[pl.wallId]!;
  const a = s.p.wallNodes[wall.startNode]!,
    b = s.p.wallNodes[wall.endNode]!;
  const len = Math.hypot(b.x - a.x, b.y - a.y),
    dx = (b.x - a.x) / len,
    dy = (b.y - a.y) / len;
  const pt = (x: number, zMm: number, d = 100) => ({
    floorId,
    x: a.x + x * dx - d * dy,
    y: a.y + x * dy + d * dx,
    zMm,
  });
  const wire = (...points: ReturnType<typeof pt>[]) => ({
    status: 'free' as const,
    points,
    deviceId: s.k('S1'),
    toDeviceId: s.k('S2'),
    edgeIds: [],
  });
  const cables = [
    wire(pt(500, -50), pt(500, 500)),
    wire(pt(500, 800), pt(500, 250)),
    wire(pt(500, 0, -100), pt(500, 500, -100)),
    wire(pt(500, 300), pt(2500, 300)),
    wire(pt(2000, 300), pt(500, 300)),
  ];
  const totals = chaseLengths(s.p, cables);
  expect(totals.map((t) => t.vertical)).toEqual([500, 300, 500, 0, 0]);
  expect(totals.map((t) => t.horizontal)).toEqual([0, 0, 0, 2000, 0]);
  s.run(addOpening({ wallId: wall.id, kind: 'door', offsetMm: 1500, widthMm: 800 }));
  expect(chaseLengths(s.p, cables)[3]?.horizontal).toBe(1200);
  const sdk = { ...s.p, walls: { ...s.p.walls, [wall.id]: { ...wall, type: 'drywall' as const } } };
  expect(chaseLengths(sdk, cables).every((t) => !t.vertical && !t.horizontal)).toBe(true);
});

it('prostup vyžaduje oba líce, respektuje otvor a sdílí stejné místo i v opačném směru', () => {
  const s = build(),
    floorId = s.floorOf(0);
  const pl = s.p.devices[s.k('S1')]!.placement;
  if (pl.kind !== 'wall') throw Error('wall');
  const wall = s.p.walls[pl.wallId]!;
  const a = s.p.wallNodes[wall.startNode]!,
    b = s.p.wallNodes[wall.endNode]!;
  const len = Math.hypot(b.x - a.x, b.y - a.y),
    dx = (b.x - a.x) / len,
    dy = (b.y - a.y) / len;
  const pt = (d: number, zMm = 300) => ({
    floorId,
    x: a.x + 1500 * dx - d * dy,
    y: a.y + 1500 * dy + d * dx,
    zMm,
  });
  const wire = (...points: ReturnType<typeof pt>[]) => ({ status: 'free' as const, points });
  const cables = [
    wire(pt(-300), pt(0), pt(300)),
    wire(pt(300), pt(-300)),
    wire(pt(-300, 500), pt(300, 500)),
    wire(pt(300), pt(100)),
    wire(pt(300, -80), pt(-300, -80)),
    wire(pt(300, 2300), pt(-300, 2300)),
  ];
  expect(penetrationCounts(s.p, cables)).toEqual([1, 0, 1, 0, 0, 1]);
  s.run(addOpening({ wallId: wall.id, kind: 'door', offsetMm: 1500, widthMm: 800 }));
  expect(penetrationCounts(s.p, cables)).toEqual([0, 0, 0, 0, 0, 1]);
});

describe('vedení ke stropnímu světlu a volba u kabelu', () => {
  /** Spínač a stropní světlo v místnosti, kde je nakreslená jen trasa v podlaze. */
  const room = (layings: ('floorConduit' | 'ceilingConduit')[]) => {
    const ids = createSeededIdGenerator(9);
    const user: CommandContext = { ids, actor: 'user' };
    let p: Project = createProject({ name: 'S' }, ids);
    const run = (cmd: Command) => void (p = execute(p, cmd, user).state);
    run(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
    const floorId = p.floorOrder[0]!;
    const corners = [
      { x: 0, y: 0 },
      { x: 5000, y: 0 },
      { x: 5000, y: 4000 },
      { x: 0, y: 4000 },
    ];
    run(addWalls({ floorId, points: corners, closed: true, thicknessMm: 200 }));
    const place = (catalogCode: string, x: number, y: number, ceiling: boolean) => {
      const id = ids.next();
      const snap = ceiling ? null : snapToWallFace(p, floorId, { x, y }, 300);
      run(
        placeDevice({
          id,
          floorId,
          catalogCode,
          placement: snap
            ? { kind: 'wall', wallId: snap.wallId, offsetMm: snap.offsetMm, side: snap.side }
            : { kind: 'free', x, y, rotationDeg: 0 },
          mounting: ceiling ? 'ceiling' : 'wall',
          heightMm: ceiling ? null : 1200,
        }),
      );
      return id;
    };
    const a = place('GEN-SP-6', 1000, 120, false);
    const b = place('GEN-SP-6', 4000, 120, false);
    const light = place('GEN-SV-STROP', 2500, 2000, true);
    run(connectDevice({ deviceId: b, to: { kind: 'device', deviceId: a }, traveller: true }));
    run(connectDevice({ deviceId: light, to: { kind: 'device', deviceId: b } }));
    for (const laying of layings)
      run(
        addRoutePath({
          floorId,
          laying,
          zMm: laying === 'floorConduit' ? 0 : 2600,
          points: [
            { x: 800, y: 160 },
            { x: 4200, y: 160 },
          ],
        }),
      );
    return {
      run,
      a,
      b,
      light,
      cable: (id: Id) => routeCable(p, opts, id, 'power')!,
      get p() {
        return p;
      },
    };
  };
  const heights = (c: { points: { zMm: number }[] }) => c.points.map((q) => q.zMm);

  it('přívody ve stejném bodě nezapočtou žádnou pojmenovanou trasu', () => {
    const s = room([]);
    s.run(
      addRoutePath({
        floorId: s.p.floorOrder[0]!,
        laying: 'floorConduit',
        zMm: 0,
        points: [
          { x: 2500, y: 200 },
          { x: 2500, y: 3200 },
        ],
      }),
    );
    const row = cableTable(s.p, opts).rows.find((r) => r.deviceId === s.b)!;
    expect(row).toMatchObject({ status: 'direct', routes: [] });
    expect(row.layings).toContain('floorConduit');
    expect(row.lengthMm).toBeGreaterThan(3000);
    expect(routingHeight(s.p, s.p.devices[s.light]!, null, opts)).toMatchObject({
      heightMm: 2600,
      heightDefaulted: true,
    });
  });
  it('ke světlu nevede podlahou, ani když jiná trasa není', () => {
    const s = room(['floorConduit']);
    expect(Math.min(...heights(s.cable(s.b)))).toBe(0);
    const c = s.cable(s.light);
    expect(c).toMatchObject({ status: 'free', edgeIds: [] });
    expect(c.findings).toContain('directPlane');
    const row = cableTable(s.p, opts).rows.find((r) => r.deviceId === s.light)!;
    expect(row.layings).toContain('ceilingConduit');
    expect(row.segments?.[0]?.from.zMm).toBe(2600);
    expect(heights(c)).toEqual([2600, 2600, 2600, 1200]);
    // po stropě přímo, dolů až po stěně u spínače
    const [q, r] = c.points.slice(-2);
    expect([q!.x, q!.y]).toEqual([r!.x, r!.y]);
  });

  it('přívod obejde uložení překladu, prodlouží kabel a zachová trasu v pohledu', () => {
    const s = room(['ceilingConduit']);
    const wall = Object.values(s.p.walls)[0]!;
    s.run(updateDevice({ id: s.b, cableEntry: 'ceilingConduit' }));
    const before = s.cable(s.b);
    s.run(addOpening({ wallId: wall.id, kind: 'door', offsetMm: 3400, widthMm: 900 }));
    const cable = s.cable(s.b);
    expect(cable.lintelDetour).toBe(true);
    expect(cable.lengthMm! - before.lengthMm!).toBe(300);
    expect(cable.lengthMm!).toBeGreaterThan(before.lengthMm!);
    expect(cable.points.some((q) => q.x === 4150)).toBe(true);
    const view = wallElevation(s.p, wall, 'right');
    for (const list of [[], [cable]]) {
      const { lines } = elevationWiring(s.p, wall, 'right', view, list);
      expect(lines.some((l) => l.x === 4150 && l.x2 === 4150 && Math.max(l.z, l.z2) === 2600)).toBe(
        true,
      );
      expect(lines.some((l) => l.x === 4150 && l.x2 === 4000)).toBe(false);
      if (list.length) expect(lines.some((l) => l.planned && l.x === 4150)).toBe(false);
      expect(
        lines.some(
          (l) =>
            l.x === 4000 &&
            l.x2 === 4000 &&
            Math.max(l.z, l.z2) > 2200 &&
            Math.min(l.z, l.z2) < 2000,
        ),
      ).toBe(false);
    }
  });
  it('vlastní výška trasy nad překladem nevytvoří zpátečku ani druhý přívod', () => {
    const s = room([]);
    const wall = Object.values(s.p.walls)[0]!;
    s.run(updateDevice({ id: s.b, cableEntry: 'ceilingConduit' }));
    s.run(addOpening({ wallId: wall.id, kind: 'door', offsetMm: 3400, widthMm: 900 }));
    s.run(
      addRoutePath({
        floorId: wall.floorId,
        laying: 'ceilingConduit',
        zMm: 2450,
        points: [
          { x: 800, y: 160 },
          { x: 4200, y: 160 },
        ],
      }),
    );
    const cable = s.cable(s.b);
    expect(cable.points.slice(2, 5).map((pt) => [pt.x, pt.y, pt.zMm])).toEqual([
      [4150, 100, 1970],
      [4150, 100, 2450],
      [4150, 160, 2450],
    ]);
    const onRoute = { ...cable.points[0]!, y: 160, zMm: 2450 };
    const straight = [
      cable.points[0]!,
      { ...cable.points[0]!, zMm: 2450 },
      onRoute,
      ...cable.points.slice(5),
    ];
    const reverse = avoidLintels(s.p, straight.reverse(), true);
    expect(reverse?.points).toEqual(
      [...cable.points.slice(0, 5), onRoute, ...cable.points.slice(5)].reverse(),
    );
    expect(reverse?.extra).toBe(300);
    const { lines } = elevationWiring(s.p, wall, 'right', wallElevation(s.p, wall, 'right'), [
      cable,
    ]);
    expect(
      lines
        .filter((l) => l.x === 4150 || l.x2 === 4150)
        .map((l) => [l.x, l.z, l.x2, l.z2, l.planned]),
    ).toEqual([
      [4000, 1970, 4150, 1970, false],
      [4150, 1970, 4150, 2450, false],
    ]);
  });
  /** Délka nakreslené lomené čáry. */
  const drawn = (c: { points: { x: number; y: number; zMm: number }[] }) =>
    c.points
      .slice(1)
      .reduce(
        (sum, q, i) =>
          sum + Math.hypot(q.x - c.points[i]!.x, q.y - c.points[i]!.y, q.zMm - c.points[i]!.zMm),
        0,
      );
  const corridor = (s: ReturnType<typeof room>, y2 = 400) =>
    s.run(
      addRoutePath({
        floorId: s.p.floorOrder[0]!,
        laying: 'ceilingConduit',
        zMm: 2600,
        points: [
          { x: 700, y: 400 },
          { x: 4800, y: y2 },
        ],
      }),
    );
  it.each([
    ['rovnoběžně se zdí', 400],
    ['mírně šikmo ke zdi', 440],
  ])('po obejití překladu se napojí rovnou na trasu vedenou %s', (_, y2) => {
    const s = room([]);
    const wall = Object.values(s.p.walls)[0]!;
    s.run(updateDevice({ id: s.b, cableEntry: 'ceilingConduit' }));
    corridor(s, y2);
    const before = s.cable(s.b);
    s.run(addOpening({ wallId: wall.id, kind: 'door', offsetMm: 4400, widthMm: 700 }));
    const cable = s.cable(s.b);
    expect(cable.lintelDetour).toBe(true);
    // stranou pod překladem, nahoru a kolmo na trasu; nic se nevrací nad prvek
    const x = 4400 - 350 - 250 - 50;
    const flat = cable.points.map((q) => [q.x, q.zMm] as const);
    expect(flat.some(([px, z]) => Math.abs(px - 4000) < 5 && z === 2600)).toBe(false);
    expect(flat.filter(([px, z]) => Math.abs(px - x) < 5 && z === 2600)).toHaveLength(2);
    // vodorovný posun po zdi nahradí stejně dlouhý kus trasy
    expect(Math.abs(cable.lengthMm! - before.lengthMm!)).toBeLessThan(10);
    expect(cable.pathMm + cable.stubMm).toBeCloseTo(drawn(cable), 3);
  });
  /** Tvárnice s kanály po 125 mm; spínač stojí `offset` mm od nejbližší osy kanálu. */
  const withChannels = (offset: number) => {
    const s = room([]);
    const wall = Object.values(s.p.walls)[0]!;
    s.run(updateDevice({ id: s.b, cableEntry: 'ceilingConduit' }));
    corridor(s);
    s.run(
      updateWall({
        id: wall.id,
        masonry: {
          name: 'PORFIX AKU P20/1,8 PD 125',
          length: 248,
          height: 249,
          depth: 125,
          bed: 1,
          joint: 2,
          shift: 125,
          left: 0,
          right: 0,
          base: 0,
          top: 0,
          reverse: false,
          minBond: 100,
          bearing: 250,
          lintelHeight: 250,
        },
      }),
    );
    const at = { floorId: wall.floorId, x: 4000, y: 100, zMm: 1200 };
    const riser = wallRiser(s.p, wall.id, at, 2600)!;
    const axis = riser.points.at(-1)!.x;
    const place = s.p.devices[s.b]!.placement;
    if (place.kind !== 'wall') throw Error('wall');
    s.run(
      moveDevice({
        id: s.b,
        placement: { ...place, offsetMm: place.offsetMm + axis - 4000 + offset },
      }),
    );
    return { s, wall, axis };
  };
  it('krabice u kanálu: kabel vede kanálem bez drážky a rovnou na trasu', () => {
    const { s, axis } = withChannels(20);
    const c = s.cable(s.b);
    expect(c.points.slice(0, 4).map((q) => [q.x, q.y, q.zMm])).toEqual([
      [axis + 20, 100, 1200],
      [axis, 100, 1200],
      [axis, 100, 2600],
      [axis, 400, 2600],
    ]);
    expect(c.risers).toMatchObject([
      { deviceId: s.b, channel: true, touches: true, move: null },
      { deviceId: s.a, channel: true, touches: false, lengthMm: 38.5 },
    ]);
    expect(c.pathMm + c.stubMm).toBeCloseTo(drawn(c), 3);
    expect(chaseLengths(s.p, [c])).toEqual([{ vertical: 0, horizontal: 38.5 }]);
  });
  it('krabice mimo kanál: drážka ke kanálu a doporučený posun, ruční poloha zůstane', () => {
    const { s, axis } = withChannels(60);
    const before = s.p.devices[s.b]!;
    const c = s.cable(s.b);
    const [riser] = c.risers!;
    expect(riser).toMatchObject({ channel: true, touches: false });
    expect(riser!.lengthMm).toBeCloseTo(60, 3);
    expect(riser!.move!.x).toBeCloseTo(-60, 3);
    expect(c.points[2]).toMatchObject({ x: axis, zMm: 2600 });
    expect(s.p.devices[s.b]).toBe(before);
    expect(chaseLengths(s.p, [c])[0]!.horizontal).toBeCloseTo(60 + 38.5, 3);
  });
  it('kanál přerušený překladem přeskočí na nejbližší průběžný', () => {
    const { s, wall } = withChannels(20);
    s.run(addOpening({ wallId: wall.id, kind: 'door', offsetMm: 4400, widthMm: 700 }));
    const c = s.cable(s.b);
    const [riser] = c.risers!;
    expect(riser).toMatchObject({ channel: true, touches: false, move: null });
    expect(c.points[1]!.x).toBeLessThanOrEqual(3800);
    expect(c.points[1]!.x).toBeGreaterThan(3650);
    expect(c.points.some((q) => q.zMm === 2600 && q.x > 3800)).toBe(false);
    const { lines } = elevationWiring(s.p, wall, 'right', wallElevation(s.p, wall, 'right'), [c]);
    expect(lines.some((l) => l.x === c.points[1]!.x && l.x2 === l.x)).toBe(true);
    expect(lines.some((l) => l.planned)).toBe(false);
  });
  it.each(['floorConduit', 'ceilingConduit'] as const)(
    'přívod na horní rám okna přes %s zachová trasu i metráž',
    (laying) => {
      const s = room([laying]);
      const wall = Object.values(s.p.walls)[0]!;
      s.run(updateDevice({ id: s.b, heightMm: 2450, cableEntry: laying }));
      const before = s.cable(s.b);
      s.run(
        addOpening({
          wallId: wall.id,
          kind: 'window',
          offsetMm: 4000,
          widthMm: 1000,
          sillMm: 950,
          heightMm: 1500,
        }),
      );
      const c = s.cable(s.b);
      expect(c.status).toBe('route');
      // stropem se úhyb vedle překladu vejde do cesty po trase, podlahou se kabel vrací k rámu
      if (laying === 'floorConduit') expect(c.lengthMm!).toBeGreaterThan(before.lengthMm!);
      else expect(c.lengthMm!).toBe(before.lengthMm!);
      expect(c.points.some((pt) => pt.x === (laying === 'floorConduit' ? 3450 : 3200))).toBe(true);
      expect(c.edgeIds).toEqual(before.edgeIds);
    },
  );
  it('plánovaný přívod od rámu skončí nad ostěním i se stropem ve výšce překladu', () => {
    const s = room(['ceilingConduit']);
    const wall = Object.values(s.p.walls)[0]!;
    s.run(updateDevice({ id: s.b, heightMm: 2450, cableEntry: 'ceilingConduit' }));
    s.run(
      addOpening({
        wallId: wall.id,
        kind: 'window',
        offsetMm: 4000,
        widthMm: 1000,
        sillMm: 950,
        heightMm: 1500,
      }),
    );
    const view = wallElevation(s.p, wall, 'right');
    const { lines, blocked } = elevationWiring(s.p, wall, 'right', view, []);
    expect(blocked.has(s.b)).toBe(false);
    expect(lines).toContainEqual(
      expect.objectContaining({ planned: true, x: 3200, x2: 3200, z: 2450, z2: 2600 }),
    );
    expect(lines.some((l) => l.x === 3200 && l.x2 === 4000)).toBe(false);
  });
  /** Místa, kde se kabel v půdorysu vrací po vlastní stopě. */
  const returns = (c: { points: { x: number; y: number }[] }) => {
    const flat = c.points.filter(
      (q, i) => !i || Math.hypot(q.x - c.points[i - 1]!.x, q.y - c.points[i - 1]!.y) > 1,
    );
    return flat.slice(1, -1).filter((q, i) => {
      const u = { x: q.x - flat[i]!.x, y: q.y - flat[i]!.y };
      const v = { x: flat[i + 2]!.x - q.x, y: flat[i + 2]!.y - q.y };
      return (u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)) < -0.99;
    });
  };
  /** Prvek b nahrazený prvkem pod překladem okna širokého 1 m. */
  const atWindow = (catalogCode: string, x: number, center = x) => {
    const s = room([]);
    const wall = Object.values(s.p.walls)[0]!;
    s.run(updateDevice({ id: s.b, catalogCode, heightMm: 2200, cableEntry: 'ceilingConduit' }));
    const place = s.p.devices[s.b]!.placement;
    if (place.kind !== 'wall') throw Error('wall');
    s.run(moveDevice({ id: s.b, placement: { ...place, offsetMm: place.offsetMm + x - 4000 } }));
    s.run(
      addOpening({
        wallId: wall.id,
        kind: 'window',
        offsetMm: center,
        widthMm: 1000,
        sillMm: 900,
        heightMm: 1300,
      }),
    );
    return s;
  };
  it.each([
    ['GEN-ZAL-MOTOR', 3000],
    ['GEN-OKNO-KONTAKT', 3000],
    ['GEN-ZAL-MOTOR', 3400],
    ['GEN-OKNO-KONTAKT', 3400],
  ])('%s na okně se po obejití překladu nevrací nad okno (x = %s)', (code, x) => {
    const s = atWindow(code, x);
    corridor(s);
    const c = routeAll(s.p, opts).find((q) => q.deviceId === s.b)!;
    expect(c.status).toBe('route');
    expect(c.points.some((q) => q.zMm === 2600 && Math.abs(q.x - x) < 5)).toBe(false);
    expect(returns(c)).toEqual([]);
    expect(c.pathMm + c.stubMm).toBeCloseTo(drawn(c), 3);
  });
  it.each([
    ['vlevo', 1000, -1],
    ['vpravo', 4600, 1],
  ])('překlad obejde na té straně, kde trasa pokračuje (%s)', (_, target, side) => {
    // blíž je vždy opačný okraj překladu
    const x = 2800 - side * 20;
    const s = atWindow('GEN-ZAL-MOTOR', x, 2800);
    const other = s.p.devices[s.a]!.placement;
    if (other.kind !== 'wall') throw Error('wall');
    s.run(moveDevice({ id: s.a, placement: { ...other, offsetMm: target } }));
    corridor(s);
    const c = s.cable(s.b);
    expect(c.status).toBe('route');
    expect(Math.sign(c.points.find((q) => q.zMm === 2600)!.x - x)).toBe(side);
    expect(returns(c)).toEqual([]);
  });
  it('přímý kabel ve stropě se po obejití překladu nevrací nad prvek', () => {
    const s = room([]);
    const wall = Object.values(s.p.walls)[0]!;
    s.run(setCableEntry({ deviceId: s.b, kind: 'power', entry: 'ceilingConduit' }));
    s.run(addOpening({ wallId: wall.id, kind: 'door', offsetMm: 4400, widthMm: 700 }));
    for (const bends of [[], [{ x: 3000, y: 2000 }]]) {
      if (bends.length) s.run(setCableBends({ deviceId: s.b, kind: 'power', bends }));
      const c = s.cable(s.b);
      expect(c.status).toBe('free');
      expect(c.lintelDetour).toBe(true);
      expect(c.points.some((q) => q.zMm === 2600 && Math.abs(q.x - 4000) < 5)).toBe(false);
      expect(returns(c)).toEqual([]);
      expect(c.pathMm).toBeCloseTo(drawn(c), 3);
    }
  });
  it('trasa, kterou by kabel nejel, ho nestáhne k sobě a zpátky', () => {
    const s = room([]);
    s.run(
      addRoutePath({
        floorId: s.p.floorOrder[0]!,
        laying: 'floorConduit',
        zMm: 0,
        points: [
          { x: 4600, y: 200 },
          { x: 4600, y: 3200 },
        ],
      }),
    );
    const c = s.cable(s.b);
    expect(returns(c)).toEqual([]);
    expect(c.points.every((q) => q.x <= 4000.01)).toBe(true);
    expect(c.pathMm + c.stubMm).toBeCloseTo(3000 + 2 * 1200, 3);
    expect(c.pathMm + c.stubMm).toBeCloseTo(drawn(c), 3);
  });
  it('kabel z rámečku se nevrací přes hlavní krabici ke kanálu', () => {
    const { s, axis } = withChannels(-40);
    s.run(updateDevice({ id: s.light, catalogCode: 'GEN-SP-6', mounting: 'wall', heightMm: 1200 }));
    const place = s.p.devices[s.b]!.placement;
    if (place.kind !== 'wall') throw Error('wall');
    s.run(moveDevice({ id: s.light, placement: place }));
    s.run(joinFrame({ deviceId: s.b, targetId: s.light, index: 1, pitchMm: 71 }));
    const c = s.cable(s.b);
    const feed = resolveDevice(s.p, s.p.devices[s.light]!)!.pose;
    const own = c.points[0]!;
    // kanál leží mezi oběma krabicemi
    expect((own.x - axis) * (feed.x - axis)).toBeLessThan(0);
    expect(c.points[1]).toMatchObject({ x: axis, zMm: 1200 });
    expect(returns(c)).toEqual([]);
    expect(c.pathMm + c.stubMm).toBeCloseTo(drawn(c), 3);
  });
  it('zamčený kabel přes překlad nelze vykázat jako platnou trasu', () => {
    const s = room(['ceilingConduit']);
    const c = s.cable(s.b);
    s.run(
      setCableLocked({
        deviceId: s.b,
        kind: 'power',
        locked: true,
        frozen: { points: c.points, edgeIds: c.edgeIds, lengthMm: c.pathMm + c.stubMm },
      }),
    );
    s.run(
      addOpening({
        wallId: Object.values(s.p.walls)[0]!.id,
        kind: 'door',
        offsetMm: 3400,
        widthMm: 900,
      }),
    );
    const bad = s.cable(s.b);
    expect(bad.status).toBe('noRoute');
    expect(bad.findings).toContain('lintelConflict');
    expect(cableTable(s.p, opts).rows.find((r) => r.deviceId === s.b)).toMatchObject({
      status: 'noRoute',
      segments: [],
      findings: expect.arrayContaining(['lintelConflict', 'noRoute']),
    });
    expect(bad.lengthMm).toBeNull();
    expect(bad.points).toEqual([]);
  });
  it('s trasou ve stropě vede po ní', () => {
    const s = room(['floorConduit', 'ceilingConduit']);
    const c = s.cable(s.light);
    expect(c.status).toBe('route');
    expect(Math.min(...heights(c))).toBe(1200);
  });

  it('bez jakékoli trasy zůstane bez trasy', () => {
    const s = room([]);
    expect(s.cable(s.light).status).toBe('noRoute');
  });

  it('volba u kabelu platí jen pro něj a má přednost před prvkem', () => {
    const s = room(['floorConduit', 'ceilingConduit']);
    const low = s.cable(s.light);
    s.run(updateDevice({ id: s.b, cableEntry: 'ceilingConduit' }));
    s.run(setCableEntry({ deviceId: s.b, kind: 'power', entry: 'floorConduit' }));
    expect(Math.min(...heights(s.cable(s.b)))).toBe(0);
    expect(heights(s.cable(s.light))).toEqual(heights(low));
    s.run(setCableEntry({ deviceId: s.light, kind: 'power', entry: 'floorConduit' }));
    expect(Math.min(...heights(s.cable(s.light)))).toBe(0);
    for (const deviceId of [s.b, s.light])
      s.run(setCableEntry({ deviceId, kind: 'power', entry: null }));
    expect(Object.keys(s.p.cables)).toHaveLength(0);
  });

  it('volba bez odpovídající trasy vede kabel v té rovině přímo', () => {
    const s = room([]);
    s.run(setCableEntry({ deviceId: s.b, kind: 'power', entry: 'ceilingConduit' }));
    const c = s.cable(s.b);
    expect(c.status).toBe('free');
    expect(heights(c)).toEqual([1200, 2600, 2600, 1200]);
    s.run(
      setCableLocked({
        deviceId: s.b,
        kind: 'power',
        locked: true,
        frozen: { points: c.points, edgeIds: [], lengthMm: c.pathMm },
      }),
    );
    expect(() => s.run(setCableEntry({ deviceId: s.b, kind: 'power', entry: null }))).toThrow();
  });

  it('ruční volné vedení ke světlu jde stropem', () => {
    const s = room(['floorConduit']);
    s.run(setCableBends({ deviceId: s.light, kind: 'power', bends: [{ x: 4000, y: 2000 }] }));
    const c = s.cable(s.light);
    expect(heights(c)).toEqual([2600, 2600, 2600, 2600, 1200]);
    expect(c.findings).toContain('free');
  });
});

it('hvězda KNX měří cestu přes zdroj a uzavřená smyčka je chyba', () => {
  const s = build();
  const lineId = Object.values(s.p.busLines)[0]!.id;
  s.run(setBusTopology({ lineId, topology: 'star' }));
  const a = bus(s, 'B1'),
    b = bus(s, 'B2');
  expect(a.toPanel && b.toPanel).toBe(true);
  const report = busLineLengths(s.p, opts, [a, b])[0]!;
  expect(report.deviceMaxMm).toBeCloseTo(a.lengthMm! + b.lengthMm!, 3);
  const loop = busLineLengths(s.p, opts, [
    { ...a, toPanel: false, toDeviceId: b.deviceId },
    { ...b, toPanel: false, toDeviceId: a.deviceId },
  ])[0]!;
  expect(loop.issues).toContain('loop');
  s.run(setBusTopology({ lineId, topology: 'tree' }));
  expect(busLineLengths(s.p, opts)[0]!.issues).not.toContain('loop');
});
