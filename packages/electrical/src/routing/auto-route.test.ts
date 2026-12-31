import { planBusLink } from '../manual-bus';
import { setBusLineOrder, setProtectionDefaults } from '../wiring-commands';
import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  SUGGESTED_PROTECTION,
  type AutoRouteSettings,
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  effectiveRouteNodes,
  execute,
  setConduitLayers,
} from '@ed/core';
import {
  addOpening,
  proposeBlinds,
  addRiser,
  addRoutePath,
  detectFloorRooms,
  addWalls,
  applyPipeNet,
  applyRouteNet,
  distance,
  floorWallCrossings,
  joinFrame,
  moveDevice,
  moveRouteNode,
  placeDevice,
  saveProtection,
  setRouteDiscipline,
  setRouteEdgeLocked,
  snapToWallFace,
  updateDevice,
  updateRoom,
} from '@ed/geometry';
import { resetCableRoutes } from './reset';
import { addRackDevice, createRack, linkPort } from '@ed/lowvoltage';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import {
  setCableType,
  setAutoRoute,
  setCableBends,
  setCableEntry,
  setCableFree,
  setCableReserves,
} from '../cable-commands';
import {
  addPanelDevice,
  connectDevice,
  createPanel,
  removePanelDevice,
  updatePanelDevice,
} from '../connection-commands';
import { traceToPanel } from '../connections';
import { setCircuitPhase, setRuleOverride } from '../wiring-commands';
import { proposeCableRemedy, remedyState, withoutSharedCorridors } from '../cable-remedy';
import { cableSizing, setCableSizing } from '../cable-sizing';
import {
  type AutoRoutePlan,
  cableChanges,
  cableDetail,
  cableTable,
  circuitRoutes,
  proposeRoutes,
  routeAll,
} from './index';

const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (code: string): CatalogItem | null => byCode.get(code) ?? null;
const opts = { itemOf, profile: loadBuiltinProfile('CZ-2026-12') };

type Pt = [number, number];

/** Stavitel projektu: stěny 100 mm, rozvaděč R, jističe F1, F2 … a zásuvky. */
function house(walls: { points: Pt[]; closed?: boolean }[], panelAt: Pt = [1000, 50]) {
  const ids = createSeededIdGenerator(11);
  let p: Project = createProject({ name: 'A' }, ids);
  const run = (c: Command, actor: 'user' | 'automation' = 'user') =>
    (p = execute(p, c, { ids, actor }).state);
  run(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
  const floorId = p.floorOrder[0]!;
  for (const w of walls)
    run(
      addWalls({
        floorId,
        points: w.points.map(([x, y]) => ({ x, y })),
        closed: w.closed ?? false,
        thicknessMm: 100,
      }),
    );
  const key = new Map<string, Id>();
  const place = (k: string, code: string, [x, y]: Pt, heightMm: number | null, floor = floorId) => {
    const ceiling = itemOf(code)!.mounting === 'ceiling';
    const snap = ceiling ? null : snapToWallFace(p, floor, { x, y }, 300);
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: floor,
        catalogCode: code,
        placement: snap
          ? { kind: 'wall', wallId: snap.wallId, offsetMm: snap.offsetMm, side: snap.side }
          : { kind: 'free', x, y, rotationDeg: 0 },
        mounting: ceiling ? 'ceiling' : 'wall',
        heightMm,
      }),
    );
    key.set(k, id);
    return id;
  };
  const r = place('R', 'GEN-RZV', panelAt, 1500);
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: r, label: 'R' }));
  let seeds = 100;
  const s = {
    ids,
    floorId,
    run,
    key,
    get p() {
      return p;
    },
    id: (k: string) => key.get(k)!,
    breaker: (label: string) => {
      const id = ids.next();
      run(addPanelDevice({ id, panelId, kind: 'breaker', label }));
      key.set(label, id);
    },
    /** Nezapojené svítidlo nebo vypínač. */
    device: (k: string, code: string, at: Pt, heightMm: number | null) =>
      place(k, code, at, heightMm),
    /** Zásuvka připojená na jistič nebo jinou zásuvku; připojení jako od automatiky. */
    socket: (k: string, at: Pt, to: string | null, o: { manual?: boolean; floor?: Id } = {}) => {
      place(k, 'GEN-ZAS-1', at, 300, o.floor);
      if (!to) return;
      const t = key.get(to)!;
      run(
        connectDevice({
          deviceId: key.get(k)!,
          to: p.panelDevices[t]
            ? { kind: 'panelDevice', panelDeviceId: t, channel: 1 }
            : { kind: 'device', deviceId: t },
        }),
        o.manual ? 'user' : 'automation',
      );
    },
    set: (v: Partial<AutoRouteSettings>) => run(setAutoRoute(v)),
    propose: (seed = ++seeds) => proposeRoutes(p, { ...opts, ids: createSeededIdGenerator(seed) }),
    apply: (plan: AutoRoutePlan) => {
      for (const c of plan.commands) run(c, 'automation');
      return p;
    },
  };
  return s;
}

const RECT: Pt[] = [
  [0, 0],
  [8000, 0],
  [8000, 3000],
  [0, 3000],
];
const room = () => house([{ points: RECT, closed: true }]);
/** Dvě místnosti s příčkou na x = 4000. */
const twoRooms = (panelAt?: Pt) =>
  house(
    [
      { points: RECT, closed: true },
      {
        points: [
          [4000, 0],
          [4000, 3000],
        ],
      },
    ],
    panelAt,
  );
const partition = (p: Project) =>
  Object.values(p.walls).find(
    (w) => p.wallNodes[w.startNode]!.x === 4000 && p.wallNodes[w.endNode]!.x === 4000,
  )!.id;
const door = (s: ReturnType<typeof house>) =>
  s.run(
    addOpening({
      wallId: partition(s.p),
      kind: 'door',
      offsetMm: 1500,
      widthMm: 800,
      heightMm: 2000,
      sillMm: 0,
    }),
  );

const codes = (plan: AutoRoutePlan) => plan.warnings.map((w) => w.code);
const cable = (p: Project, deviceId: Id) =>
  routeAll(p, opts).find((c) => c.deviceId === deviceId && c.kind === 'power')!;
/** Úseky sítě jako úsečky. */
const segments = (p: Project) => {
  const n = effectiveRouteNodes(p);
  return Object.values(p.routeEdges).map((e) => ({ e, a: n[e.a]!, b: n[e.b]! }));
};

describe('automatický návrh kabelových tras', () => {
  it('vede rovnoběžně se stěnou 200 mm od líce a k zásuvce kolmo', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [5000, 50], 'F1');
    const plan = s.propose();
    const p = plan.preview;
    expect(routeAll(p, opts)).toHaveLength(1);
    expect(cable(p, s.id('Z1')).status).toBe('route');
    // odbočka 200, podél stěny 4000, odbočka 200
    const r = circuitRoutes(p, opts);
    expect(r.circuits).toHaveLength(1);
    expect(r.circuits[0]!.routeMm).toBeCloseTo(4400, 0);
    expect(r.segments.map((x) => Math.round(x.lenMm)).sort((a, b) => a - b)).toEqual([
      200, 200, 4000,
    ]);
    // trasa je jen koridor, kolmé odbočky k prvkům se neukládají
    expect(r.corridors.map((x) => Math.round(x.lenMm))).toEqual([4000]);
    expect(plan.added).toBe(1);
    const long = r.segments.find((x) => x.lenMm > 1000)!;
    expect([long.a.y, long.b.y]).toEqual([250, 250]);
    // síť je jen pro silnoproud a patří automatice
    expect(Object.values(p.routes).map((x) => x.discipline)).toEqual(['electrical']);
    expect(Object.values(p.routeEdges).every((e) => e.origin === 'auto' && !e.locked)).toBe(true);
  });

  it('vzdálenost od stěny je nastavitelná', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [5000, 50], 'F1');
    s.set({ wallOffsetMm: 350 });
    const long = circuitRoutes(s.propose().preview, opts).segments.find((x) => x.lenMm > 1000)!;
    expect(long.a.y).toBe(400);
  });

  it('náhled = použitý návrh a opakované spuštění nic nepřidá ani nezdvojí', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [5000, 50], 'F1');
    s.socket('Z2', [3000, 2950], 'Z1');
    const plan = s.propose();
    s.apply(plan);
    expect(s.p.routeEdges).toEqual(plan.preview.routeEdges);
    const shape = (p: Project) =>
      segments(p)
        .map(({ a, b }) => [`${a.x},${a.y}`, `${b.x},${b.y}`].sort().join(' '))
        .sort();
    const before = shape(s.p);
    const again = s.propose();
    expect(again.removed).toBe(plan.added);
    expect(shape(s.apply(again))).toEqual(before);
    expect(Object.keys(s.p.routes)).toHaveLength(1);
  });

  it('je deterministický', () => {
    const s = twoRooms();
    door(s);
    for (const f of ['F1', 'F2']) s.breaker(f);
    s.socket('Z1', [7000, 50], 'F1');
    s.socket('Z2', [7000, 2950], 'F2');
    expect(s.propose(5).preview.routeEdges).toEqual(s.propose(5).preview.routeEdges);
  });

  it('se zakázaným prostupem vede jen dveřmi; bez dveří upozorní', () => {
    const s = twoRooms();
    s.set({ allowWalls: false });
    s.breaker('F1');
    s.socket('Z1', [7000, 50], 'F1');
    const none = s.propose();
    // důvod a místo konfliktu
    expect(none.warnings.find((w) => w.code === 'noPath')).toMatchObject({
      params: { reason: 'wall' },
      deviceIds: [s.id('Z1')],
    });
    expect(none.added).toBe(0);

    door(s);
    const plan = s.propose();
    expect(codes(plan)).not.toContain('noPath');
    const count = floorWallCrossings(s.p, s.floorId);
    for (const { a, b } of segments(plan.preview)) expect(count(a, b)).toBe(0);
    expect(circuitRoutes(plan.preview, opts).totals.penetrations).toBe(0);
    expect(cable(plan.preview, s.id('Z1')).status).toBe('route');

    s.set({ allowDoors: false });
    expect(codes(s.propose())).toContain('noPath');
  });

  it('kabel z místnosti bez dveří se na trasu za stěnou nenapojí', () => {
    const s = twoRooms();
    s.run(detectFloorRooms({ floorId: s.floorId }));
    for (const r of Object.values(s.p.rooms)) s.run(updateRoom({ id: r.id, name: 'Pracovna' }));
    s.set({ allowWalls: false });
    s.breaker('F1');
    s.socket('Z1', [3950, 1500], 'F1');
    s.socket('Z2', [4050, 1500], 'F1');
    const plan = s.propose();
    expect(plan.warnings.find((w) => w.code === 'noPath')?.params['circuits']).toContain(
      'R/F1 – Pracovna',
    );
    expect(cable(plan.preview, s.id('Z1')).status).toBe('route');
    expect(cable(plan.preview, s.id('Z2')).status).toBe('noRoute');
  });

  it('nakreslená trasa skrz stěnu je povolený prostup a započítá se', () => {
    const s = twoRooms();
    s.breaker('F1');
    s.socket('Z1', [7000, 50], 'F1');
    s.run(
      addRoutePath({
        floorId: s.floorId,
        laying: 'floorConduit',
        zMm: 0,
        points: [
          { x: 3500, y: 250 },
          { x: 4500, y: 250 },
        ],
      }),
    );
    const drawn = { ...s.p.routeEdges };
    const plan = s.propose();
    expect(codes(plan)).not.toContain('noPath');
    expect(plan.kept).toBe(1);
    for (const id of Object.keys(drawn) as Id[])
      expect(plan.preview.routeEdges[id]).toEqual(drawn[id]);
    expect(circuitRoutes(plan.preview, opts).totals.penetrations).toBe(1);
  });

  it('obejde zakázanou oblast; nejde-li obejít, upozorní', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [7000, 50], 'F1');
    const direct = circuitRoutes(s.propose().preview, opts).totals.routeMm;
    const zone = (heightMm: number) =>
      s.run(
        saveProtection({
          floorId: s.floorId,
          name: 'Topení',
          targets: ['power'],
          x: 3000,
          y: 0,
          widthMm: 500,
          heightMm,
        }),
      );
    zone(1500);
    const around = s.propose();
    expect(codes(around)).not.toContain('noPath');
    expect(circuitRoutes(around.preview, opts).totals.routeMm).toBeGreaterThan(direct + 2000);
    expect(cable(around.preview, s.id('Z1')).findings).not.toContain('protectedArea');
    zone(3000);
    expect(s.propose().warnings.find((w) => w.code === 'noPath')).toMatchObject({
      params: { reason: 'zone' },
      deviceIds: [s.id('Z1')],
    });
  });

  it('nepovolí použít návrh s nedodrženým poloměrem', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [5000, 50], 'F1');
    const type = cable(s.propose().preview, s.id('Z1')).cableType!;
    s.set({ bendRadiiMm: { [type]: 10000 } });
    const plan = s.propose();
    expect(codes(plan)).toContain('bendRadius');
    expect(plan.commands).toHaveLength(0);
    expect(plan.preview).toBe(s.p);
  });
  it('samotné trasy zachovají zapojení i při zvolené hvězdě a volné zásuvce', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [5000, 50], 'F1');
    s.socket('Z2', [4000, 50], 'Z1');
    s.socket('Z3', [3000, 50], null);
    s.set({ topology: 'star' });
    const plan = proposeRoutes(s.p, {
      ...opts,
      ids: createSeededIdGenerator(231),
      routesOnly: true,
    });
    expect(plan.preview.connections).toEqual(s.p.connections);
    expect(plan.preview.busMembers).toEqual(s.p.busMembers);
    expect(plan.connected).toBe(0);
    expect(plan.added).toBeGreaterThan(0);
  });
  it('reset zachová celou částečně zamčenou chráničku a zapojení', () => {
    const s = room();
    for (const y of [500, 900])
      s.run(
        addRoutePath({
          floorId: s.floorId,
          laying: 'floorConduit',
          zMm: -500,
          points: [
            { x: 500, y },
            { x: 900, y },
            { x: 900, y: y + 100 },
          ],
        }),
      );
    const first = Object.values(s.p.routeEdges)[0]!;
    s.run(setRouteEdgeLocked({ id: first.id, locked: true }));
    s.run(resetCableRoutes({ automaticOnly: true }));
    expect(Object.keys(s.p.routes)).toHaveLength(2);
    const before = s.p;
    s.run(resetCableRoutes({ automaticOnly: false }));
    expect(Object.keys(s.p.routes)).toEqual([first.routeId]);
    expect(Object.values(s.p.routeEdges)).toEqual(
      Object.values(before.routeEdges).filter((e) => e.routeId === first.routeId),
    );
    expect(s.p.connections).toEqual(before.connections);
    expect(Object.keys(s.p.routeNodes)).toHaveLength(3);
  });
  it('ruční, posunuté a zamčené úseky zůstanou beze změny', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [5000, 50], 'F1');
    s.apply(s.propose());
    const long = segments(s.p).find(({ a, b }) => Math.hypot(a.x - b.x, a.y - b.y) > 1000)!;
    s.run(setRouteEdgeLocked({ id: long.e.id, locked: true }));
    const locked = s.p.routeEdges[long.e.id];
    const plan = s.propose();
    expect(plan.kept).toBe(1);
    expect(plan.preview.routeEdges[long.e.id]).toEqual(locked);
    expect(cable(plan.preview, s.id('Z1')).edgeIds).toContain(long.e.id);
    s.apply(plan);
    s.run(setRouteEdgeLocked({ id: long.e.id, locked: false }));

    // posunutý uzel = ruční úprava
    const node = s.p.routeEdges[long.e.id]!.a;
    const { x, y } = s.p.routeNodes[node]!;
    s.run(moveRouteNode({ id: node, x, y: y + 300 }));
    const moved = s.propose();
    expect(moved.preview.routeNodes[node]).toEqual(s.p.routeNodes[node]);
    expect(moved.preview.routeEdges[long.e.id]).toEqual(s.p.routeEdges[long.e.id]);

    // ani podvržený příkaz automatiky zamčený úsek nesmaže
    s.run(setRouteEdgeLocked({ id: long.e.id, locked: true }));
    expect(() =>
      s.run(
        applyRouteNet({ removeEdges: [long.e.id], nodes: [], routes: [], edges: [] }),
        'automation',
      ),
    ).toThrow();
  });

  it('k rozvaděči s přívodem stropem vede zásuvkový obvod podlahou, i po posunu uzlu', () => {
    const s = room();
    s.socket('Z1', [5000, 50], null);
    s.run(updateDevice({ id: s.id('R'), cableEntry: 'ceilingConduit' }));
    const plan = s.propose();
    expect(codes(plan)).toContain('panelCeilingEntry');
    expect(codes(plan)).not.toContain('userCables');
    const c = cable(plan.preview, s.id('Z1'));
    expect(c.status).toBe('route');
    expect(c.edgeIds).toHaveLength(1);
    s.apply(plan);
    for (const n of Object.values(s.p.routeNodes).filter((x) => x.y === 250))
      s.run(moveRouteNode({ id: n.id, x: n.x, y: 400 }));
    expect(cable(s.p, s.id('Z1')).status).toBe('route');
  });

  it('úsek se sám nezamkne automatikou', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [5000, 50], 'F1');
    s.apply(s.propose());
    const id = Object.keys(s.p.routeEdges)[0] as Id;
    expect(() => s.run(setRouteEdgeLocked({ id, locked: true }), 'automation')).toThrow();
  });

  it('bez rozvaděče nezapojené zásuvky jen ohlásí', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [5000, 50], null);
    const bare = { ...s.p, panels: {}, panelDevices: {} };
    const plan = proposeRoutes(bare, { ...opts, ids: createSeededIdGenerator(9) });
    expect(codes(plan)).toEqual(expect.arrayContaining(['noPanel', 'unconnected']));
    expect(plan.commands).toEqual([]);
  });

  it('upozorní, když chybí skladba podlahy; vyplněná dá hloubku vedení', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [5000, 50], 'F1');
    expect(codes(s.propose())).toContain('floorBuildUpUnknown');
    s.run(
      setConduitLayers({
        id: s.floorId,
        floor: { thicknessMm: 100, depthMm: 80 },
        ceiling: { thicknessMm: 0, depthMm: 0 },
      }),
    );
    const plan = s.propose();
    expect(codes(plan)).not.toContain('floorBuildUpUnknown');
    expect(cable(plan.preview, s.id('Z1')).status).toBe('route');
    expect(segments(plan.preview).every(({ a }) => a.zMm === -80)).toBe(true);
  });

  it('jiné podlaží bez stoupačky ohlásí, se stoupačkou projde', () => {
    const s = room();
    s.run(addFloor({ name: '2.NP', clearHeightMm: 2600, elevationMm: 3000 }));
    const up = s.p.floorOrder[1]!;
    s.run(
      addWalls({
        floorId: up,
        points: RECT.map(([x, y]) => ({ x, y })),
        closed: true,
        thicknessMm: 100,
      }),
    );
    s.breaker('F1');
    s.socket('Z1', [5000, 50], 'F1', { floor: up });
    expect(codes(s.propose())).toContain('noRiser');
    s.run(
      addRoutePath({
        floorId: s.floorId,
        laying: 'floorConduit',
        zMm: 0,
        points: [
          { x: 1500, y: 250 },
          { x: 1800, y: 250 },
        ],
      }),
    );
    const from = Object.values(s.p.routeNodes).find((n) => n.x === 1800)!.id;
    s.run(addRiser({ nodeId: from, toFloorId: up, zMm: 0 }));
    const plan = s.propose();
    expect(codes(plan)).not.toContain('noRiser');
    expect(cable(plan.preview, s.id('Z1')).status).toBe('route');
  });
});

describe('nezapojené zásuvky', () => {
  it('prázdný rozvaděč: doplní jistič, připojí zásuvky a navrhne trasy', () => {
    const s = room();
    s.socket('Z1', [3000, 50], null);
    s.socket('Z2', [5000, 50], null);
    const plan = s.propose();
    expect(plan.connected).toBe(2);
    expect(plan.addedDevices).toHaveLength(1);
    expect(codes(plan)).not.toContain('unconnected');
    expect(cable(plan.preview, s.id('Z2')).status).toBe('route');
    // použití = náhled, opakovaný návrh už nic nepřipojuje
    s.apply(plan);
    const targets = (p: Project) =>
      Object.values(p.connections)
        .map((c) => [c.deviceId, c.to])
        .sort();
    expect(targets(s.p)).toEqual(targets(plan.preview));
    expect(Object.values(s.p.panelDevices).map((d) => d.kind)).toEqual(['breaker']);
    const again = s.propose();
    expect(again.connected).toBe(0);
    expect(again.addedDevices).toEqual([]);
    expect(again.preview.connections).toEqual(s.p.connections);
  });

  it('potvrzené jištění doplní i do hotového zapojení, samotné trasy ho nemění', () => {
    const s = room();
    s.socket('Z1', [3000, 50], null);
    s.socket('Z2', [5000, 50], null);
    s.apply(s.propose());
    expect(codes(s.propose())).toContain('protectionMissing');
    s.run(setProtectionDefaults({ defaults: SUGGESTED_PROTECTION }));
    const plan = s.propose();
    expect(plan.protection.map((c) => c.kind)).toEqual([
      'addPanelDevice',
      'protection',
      'addPanelDevice',
    ]);
    s.apply(plan);
    const list = Object.values(s.p.panelDevices);
    expect(list.map((d) => d.kind).sort()).toEqual(['breaker', 'rcd', 'spd']);
    expect(list.find((d) => d.kind === 'breaker')).toMatchObject({
      ratedCurrentA: 16,
      rcdId: list.find((d) => d.kind === 'rcd')!.id,
    });
    expect(s.propose().protection).toEqual([]);
  });

  it('volný jistič využije a hotové zapojení, přístroje ani fáze nemění', () => {
    const s = twoRooms();
    door(s);
    for (const f of ['F1', 'F2', 'F3']) s.breaker(f);
    s.socket('Z1', [3000, 50], 'F1');
    s.socket('Z2', [3000, 2950], 'F3', { manual: true });
    s.run(setCircuitPhase({ panelDeviceId: s.id('F1'), phase: 'L3' }), 'automation');
    s.socket('Z3', [7000, 50], null);
    const before = s.p;
    const plan = s.propose();
    expect(plan.addedDevices).toEqual([]);
    const after = plan.preview;
    for (const c of Object.values(before.connections)) expect(after.connections[c.id]).toEqual(c);
    expect(after.panelDevices).toEqual(before.panelDevices);
    for (const c of Object.values(before.circuits)) expect(after.circuits[c.id]).toEqual(c);
    const z3 = Object.values(after.connections).find((c) => c.deviceId === s.id('Z3'))!;
    expect(z3.to).toMatchObject({ panelDeviceId: s.id('F2') });
  });

  it('v místnosti se zásuvkovým obvodem se připojí k němu, dokud se vejde', () => {
    const s = room();
    s.run(detectFloorRooms({ floorId: s.floorId }));
    s.breaker('F1');
    s.socket('Z1', [3000, 50], 'F1');
    s.socket('Z2', [5000, 50], null);
    const to = (p: Project) =>
      Object.values(p.connections).find((c) => c.deviceId === s.id('Z2'))!.to;
    expect(to(s.propose().preview)).toMatchObject({ deviceId: s.id('Z1') });
    s.run(setRuleOverride({ ruleId: 'CIRCUIT.MAX_OUTLETS_SOCKET', key: 'maxOutlets', value: 1 }));
    const plan = s.propose();
    expect(to(plan.preview)).toMatchObject({ kind: 'panelDevice' });
    expect(plan.addedDevices).toHaveLength(1);
  });

  it('i jediná zásuvka v místnosti dostane samostatný obvod', () => {
    const s = twoRooms();
    door(s);
    s.run(detectFloorRooms({ floorId: s.floorId }));
    for (const f of ['F1', 'F2', 'F3']) s.breaker(f);
    s.socket('Z1', [500, 50], 'F1');
    s.socket('Z2', [3000, 2950], 'F2');
    s.socket('Z3', [4050, 2500], null);
    const to = (p: Project) =>
      Object.values(p.connections).find((c) => c.deviceId === s.id('Z3'))!.to;
    const plan = s.propose();
    expect(to(plan.preview)).toMatchObject({ panelDeviceId: s.id('F3') });
    expect(plan.addedDevices).toEqual([]);
    // do plného obvodu se nevejde
    s.run(setRuleOverride({ ruleId: 'CIRCUIT.MAX_OUTLETS_SOCKET', key: 'maxOutlets', value: 1 }));
    expect(to(s.propose().preview)).toMatchObject({ panelDeviceId: s.id('F3') });
  });

  it('místnost s více zásuvkami má vlastní okruh', () => {
    const s = twoRooms();
    door(s);
    s.run(detectFloorRooms({ floorId: s.floorId }));
    for (const f of ['F1', 'F2']) s.breaker(f);
    s.socket('Z1', [3000, 50], 'F1');
    s.socket('Z2', [5000, 50], null);
    s.socket('Z3', [7000, 2950], null);
    const p = s.propose().preview;
    const of = (k: string) => traceToPanel(p, s.id(k)).terminal!.panelDeviceId;
    expect([of('Z2'), of('Z3')]).toEqual([s.id('F2'), s.id('F2')]);
  });

  it('koupelna s povinným vlastním obvodem zůstává samostatně', () => {
    const s = twoRooms();
    door(s);
    s.run(detectFloorRooms({ floorId: s.floorId }));
    for (const r of Object.values(s.p.rooms)) s.run(updateRoom({ id: r.id, type: 'bathroom' }));
    s.run(setRuleOverride({ ruleId: 'CIRCUIT.OWN_BATHROOM', key: 'required', value: true }));
    for (const f of ['F1', 'F2']) s.breaker(f);
    s.socket('Z1', [3000, 50], 'F1');
    s.socket('Z2', [5000, 50], null);
    const p = s.propose().preview;
    expect(traceToPanel(p, s.id('Z2')).terminal!.panelDeviceId).toBe(s.id('F2'));
  });

  it('nedokončený řetěz připojí přes jeho začátek', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [3000, 50], null);
    s.socket('Z2', [5000, 50], 'Z1', { manual: true });
    const plan = s.propose();
    expect(plan.connected).toBe(2);
    const c = Object.values(s.p.connections)[0]!;
    expect(plan.preview.connections[c.id]).toEqual(c);
  });
});

describe('svítidla a vypínače', () => {
  const lit = () => {
    const s = twoRooms();
    door(s);
    s.run(detectFloorRooms({ floorId: s.floorId }));
    s.device('S1', 'GEN-SP-1', [3000, 50], 1100);
    s.device('L1', 'GEN-SV-STROP', [2000, 1500], null);
    s.device('S2', 'GEN-SP-1', [4500, 50], 1100);
    s.device('L2', 'GEN-SV-STROP', [6000, 1500], null);
    s.device('L3', 'GEN-SV-STROP', [7000, 1500], null);
    s.socket('Z1', [7500, 50], null);
    return s;
  };
  const layings = (p: Project, id: Id) => [
    ...new Set(cable(p, id).edgeIds.map((e) => p.routeEdges[e]!.laying)),
  ];

  it('jedním návrhem připojí vypínače, světla za ně a doplní jističe i vazby', () => {
    const s = lit();
    s.set({ allowWalls: false });
    const plan = s.propose();
    const p = plan.preview;
    expect(plan.connected).toBe(6);
    const to = (k: string) => Object.values(p.connections).find((c) => c.deviceId === s.id(k))!.to;
    expect(to('L1')).toEqual({ kind: 'device', deviceId: s.id('S1') });
    expect(to('L2')).toEqual({ kind: 'device', deviceId: s.id('S2') });
    expect(
      Object.values(p.controlLinks)
        .map((l) => l.target)
        .filter((t) => t.kind === 'device' && t.deviceId === s.id('L3')),
    ).toHaveLength(1);
    const count = floorWallCrossings(s.p, s.floorId);
    for (const { a, b } of segments(p)) expect(count(a, b)).toBe(0);
    for (const k of ['S1', 'L1', 'S2', 'L2', 'L3', 'Z1'])
      expect(cable(p, s.id(k)).status).toBe('route');
    // použití = náhled a opakovaný návrh nic dalšího nepřipojuje
    s.apply(plan);
    expect(circuitRoutes(s.p, opts).totals).toEqual(circuitRoutes(p, opts).totals);
    expect(s.propose().connected).toBe(0);
  });

  it('ke světlu na stropě vede stropem, k vypínači bez nastavení podlahou', () => {
    const s = lit();
    const plan = s.propose();
    expect(layings(plan.preview, s.id('L2'))).toEqual(['ceilingConduit']);
    expect(layings(plan.preview, s.id('S1'))).toEqual(['floorConduit']);
    // ani vypínač s vlastním přívodem podlahou světlo do podlahy nestáhne
    s.run(updateDevice({ id: s.id('S2'), cableEntry: 'floorConduit' }));
    expect(layings(s.propose().preview, s.id('L2'))).toEqual(['ceilingConduit']);
  });

  it('řadou světel vede jediný rovný koridor', () => {
    const s = house([{ points: RECT, closed: true }], [50, 1500]);
    s.run(detectFloorRooms({ floorId: s.floorId }));
    for (const [i, x] of [2000, 3500, 5000, 6500].entries())
      s.device(`L${i}`, 'GEN-SV-STROP', [x, 1500], null);
    const plan = s.propose();
    expect(plan.added).toBe(1);
    expect(circuitRoutes(plan.preview, opts).circuits.every((c) => !c.missing)).toBe(true);
  });
});

describe('prostup stěnou', () => {
  it('zásuvky zády k sobě spojí přímý průvrt, ne obchůzka dveřmi', () => {
    for (const mode of [
      'balanced',
      'shortest',
      'minCrossings',
      'installation',
      'maintenance',
      'minPenetrations',
      'reuse',
    ] as const) {
      const s = twoRooms();
      door(s);
      s.set({ mode });
      s.breaker('F1');
      s.socket('Z1', [3950, 2300], 'F1');
      s.socket('Z2', [4050, 2300], 'Z1');
      const plan = s.propose();
      const c = cable(plan.preview, s.id('Z2'));
      expect(c.status).toBe('route');
      // jen tloušťka stěny, bez svislic
      expect(
        Math.round(c.points.reduce((n, b, i) => n + (i ? distance(c.points[i - 1]!, b) : 0), 0)),
      ).toBe(100);
      expect(circuitRoutes(plan.preview, opts).totals.penetrations).toBe(1);
      expect(plan.warnings).toContainEqual({ code: 'wallPenetrations', params: { count: 1 } });
      // první zásuvka vede dál svou místností
      const count = floorWallCrossings(s.p, s.floorId);
      const first = cable(plan.preview, s.id('Z1'));
      expect(first.status).toBe('route');
      expect(first.points.slice(1).some((b, i) => count(first.points[i]!, b) > 0)).toBe(false);
    }
  });

  it('mírně posunuté zásuvky zády k sobě projdou stěnou také', () => {
    const s = twoRooms();
    door(s);
    s.breaker('F1');
    s.socket('Z1', [3950, 2300], 'F1');
    s.socket('Z2', [4050, 2371], 'Z1');
    const c = cable(s.propose().preview, s.id('Z2'));
    const flat = c.points.reduce((n, b, i) => n + (i ? distance(c.points[i - 1]!, b) : 0), 0);
    expect(flat).toBeLessThan(700);
  });

  it('zásuvky posunuté podél stěny: kolmo skrz a těsně podél ní, bez zajížďky ke koridoru', () => {
    for (const mode of ['balanced', 'shortest', 'minCrossings'] as const) {
      const s = twoRooms();
      door(s);
      s.set({ mode });
      s.breaker('F1');
      s.socket('Z1', [3950, 2500], 'F1');
      s.socket('Z2', [4050, 1927], 'Z1');
      const plan = s.propose();
      const c = cable(plan.preview, s.id('Z2'));
      expect(c.status).toBe('route');
      const flat = c.points.reduce((n, b, i) => n + (i ? distance(c.points[i - 1]!, b) : 0), 0);
      expect(Math.round(flat)).toBe(100 + 573);
      expect(circuitRoutes(plan.preview, opts).totals.penetrations).toBe(1);
      expect(plan.warnings).toContainEqual({ code: 'wallPenetrations', params: { count: 1 } });
      expect(cable(plan.preview, s.id('Z1')).status).toBe('route');
      // použitý návrh i opakovaný návrh dají totéž
      s.apply(plan);
      expect(cable(s.p, s.id('Z2')).lengthMm).toBe(c.lengthMm);
      expect(cable(s.propose().preview, s.id('Z2')).lengthMm).toBe(c.lengthMm);
    }
  });

  it('podél stěny neprojde příčkou, která k ní z té strany doléhá', () => {
    // příčka v pravé místnosti mezi oběma zásuvkami: volná zůstává jen levá strana
    const s = twoRooms();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 4000, y: 2200 },
          { x: 8000, y: 2200 },
        ],
        closed: false,
        thicknessMm: 100,
      }),
    );
    s.breaker('F1');
    s.socket('Z1', [3950, 2500], 'F1');
    s.socket('Z2', [4050, 1927], 'Z1');
    const c = cable(s.propose().preview, s.id('Z2'));
    expect(c.status).toBe('route');
    for (const v of c.points) if (v.y > 1940 && v.y < 2490) expect(v.x).toBeLessThan(4000);
    const long = c.points.slice(1).map((b, i) => [c.points[i]!, b] as const);
    const along = long.find(([a, b]) => Math.abs(a.y - b.y) > 500)!;
    expect(along[0].x).toBe(3950);
  });

  it('rozvod místnosti ji neopustí, i když by za stěnou sdílel koridor', () => {
    for (const mode of ['balanced', 'shortest', 'minCrossings'] as const) {
      const s = twoRooms([7000, 50]);
      door(s);
      s.run(detectFloorRooms({ floorId: s.floorId }));
      s.set({ mode });
      for (const f of ['F1', 'F2']) s.breaker(f);
      // vpravo vede podél příčky jiný obvod, vlevo je na ni přisazený celý pokoj
      s.socket('A1', [4050, 400], 'F1');
      s.socket('A2', [4050, 2700], 'A1');
      s.socket('Z1', [3950, 500], 'F2');
      s.socket('Z2', [3950, 1000], 'Z1');
      s.socket('Z3', [3950, 2600], 'Z2');
      const plan = s.propose();
      const count = floorWallCrossings(s.p, s.floorId);
      for (const k of ['Z2', 'Z3']) {
        const { status, points } = cable(plan.preview, s.id(k));
        expect(status).toBe('route');
        expect(points.slice(1).some((b, i) => count(points[i]!, b) > 0)).toBe(false);
        expect(Math.max(...points.map((v) => v.x))).toBeLessThanOrEqual(3950);
      }
      // pokoj má jediný prostup ven
      expect(circuitRoutes(plan.preview, opts).totals.penetrations).toBeLessThanOrEqual(1);
    }
  });

  it('do místnosti bez dveří vede stěnou a nic nehlásí jako nedostupné', () => {
    const s = twoRooms();
    s.breaker('F1');
    s.socket('Z1', [7000, 50], 'F1');
    const plan = s.propose();
    expect(codes(plan)).not.toContain('noPath');
    expect(cable(plan.preview, s.id('Z1')).status).toBe('route');
    expect(circuitRoutes(plan.preview, opts).totals.penetrations).toBe(1);
    // použitý návrh dá totéž
    s.apply(plan);
    expect(cable(s.p, s.id('Z1')).status).toBe('route');
  });

  it('podlahou využije i vzdálenější otvor, při zákazu dveří zůstává prostup', () => {
    const s = twoRooms();
    door(s);
    s.set({ mode: 'shortest' });
    s.breaker('F1');
    s.socket('Z1', [5900, 50], 'F1');
    const result = () => circuitRoutes(s.propose().preview, opts).circuits[0]!;
    expect(result()).toMatchObject({ penetrations: 0, missing: 0 });
    s.set({ allowDoors: false });
    expect(result()).toMatchObject({ penetrations: 1, missing: 0 });
  });

  it('dveřmi vede, když prostup nic podstatného neušetří', () => {
    const s = twoRooms();
    door(s);
    s.breaker('F1');
    s.socket('Z1', [3000, 2950], 'F1');
    s.socket('Z2', [6000, 1500], 'F1');
    expect(circuitRoutes(s.propose().preview, opts).totals.penetrations).toBe(0);
  });

  it('obvodovou stěnou ven nikdy nevede', () => {
    const s = house([
      {
        points: [
          [0, 0],
          [8000, 0],
          [8000, 6000],
          [4000, 6000],
          [4000, 3000],
          [0, 3000],
        ],
        closed: true,
      },
    ]);
    s.breaker('F1');
    s.socket('Z1', [4050, 5800], 'F1');
    const plan = s.propose();
    expect(cable(plan.preview, s.id('Z1')).status).toBe('route');
    expect(circuitRoutes(plan.preview, opts).totals.penetrations).toBe(0);
  });
});

describe('okenní kontakty', () => {
  const contact = (wire: boolean, code = 'GEN-OKNO-KONTAKT') => {
    const s = twoRooms();
    door(s);
    const panelId = Object.keys(s.p.panels)[0] as Id;
    const input = s.ids.next();
    s.run(
      addPanelDevice({ id: input, panelId, kind: 'knxBinaryInput', label: 'AFD1', channels: 4 }),
    );
    const id = s.device('K', code, [7000, 2950], 2400);
    if (wire)
      s.run(
        connectDevice({
          deviceId: id,
          to: { kind: 'panelDevice', panelDeviceId: input, channel: 1 },
        }),
      );
    return { s, id };
  };

  it.each(['GEN-OKNO-KONTAKT', 'GEN-EZS-MK', 'GEN-ZVONEK-TL'])(
    '%s vykáže EIB-YStY a respektuje vlastní kabel',
    (code) => {
      const { s, id } = contact(true, code);
      s.apply(s.propose());
      const report = () => circuitRoutes(s.p, opts).totals.byType;
      expect(report()).toEqual([
        { cableType: 'EIB-YStY 2×2×0,8 Eca (4 kV)', lengthMm: expect.any(Number) },
      ]);
      expect(report()[0]!.lengthMm).toBeGreaterThan(0);
      s.run(setCableType({ deviceId: id, kind: 'signal', cableType: 'Vlastní' }));
      expect(report()[0]!.cableType).toBe('Vlastní');
    },
  );
  it('zapojený kontakt dostane koridor jako ostatní prvky, i když jinudy nic nevede', () => {
    const { s, id } = contact(true);
    const plan = s.propose();
    expect(plan.added).toBeGreaterThan(0);
    const c = routeAll(plan.preview, opts).find((x) => x.deviceId === id)!;
    expect([c.kind, c.status]).toEqual(['signal', 'route']);
    const r = circuitRoutes(plan.preview, opts);
    expect(r.circuits.map((x) => [x.label, x.missing])).toEqual([['R/AFD1.1', 0]]);
    expect(r.totals.penetrations).toBe(0);
  });

  it('nezapojený kontakt návrh nepřipojuje ani nehlásí', () => {
    const { s } = contact(false);
    const plan = s.propose();
    expect(plan.commands).toEqual([]);
    expect(codes(plan)).not.toContain('unconnected');
  });

  it('kontakt v místnosti bez dveří ohlásí', () => {
    const { s } = contact(true);
    s.set({ allowDoors: false, allowWalls: false });
    expect(codes(s.propose())).toContain('noPath');
  });
});

describe('vstup do rozvaděče zadní stranou', () => {
  /** Rozvaděč na příčce v levé místnosti, zásuvka vpravo hned za ním. */
  const behind = () => {
    const s = twoRooms([3950, 2500]);
    door(s);
    for (const f of ['F1', 'F2']) s.breaker(f);
    s.socket('Z1', [4500, 2950], 'F1');
    return s;
  };

  it('je-li to kratší, kabel projde stěnou přímo za rozvaděčem', () => {
    const s = behind();
    const plan = s.propose();
    expect(cable(plan.preview, s.id('Z1')).status).toBe('route');
    const r = circuitRoutes(plan.preview, opts);
    expect(r.totals.penetrations).toBe(1);
    // dveřmi by to bylo přes dva metry
    expect(r.circuits[0]!.routeMm).toBeLessThan(1200);
    s.apply(plan);
    expect(circuitRoutes(s.p, opts).totals).toEqual(r.totals);
  });

  it('kabel z místnosti před rozvaděčem vede dál zepředu, i ve stejném obvodu', () => {
    for (const to of ['F1', 'F2']) {
      const s = behind();
      s.socket('Z2', [1000, 2950], to);
      const plan = s.propose();
      const front = cable(plan.preview, s.id('Z2'));
      const count = floorWallCrossings(s.p, s.floorId);
      expect(front.status).toBe('route');
      expect(front.points.slice(1).map((b, i) => count(front.points[i]!, b))).not.toContain(1);
      expect(cable(plan.preview, s.id('Z1')).status).toBe('route');
      expect(circuitRoutes(plan.preview, opts).totals.penetrations).toBe(1);
    }
  });

  it('když je cesta dveřmi kratší, stěnou nevede', () => {
    const s = twoRooms([3950, 1000]);
    door(s);
    s.breaker('F1');
    s.socket('Z1', [3000, 50], 'F1');
    expect(circuitRoutes(s.propose().preview, opts).totals.penetrations).toBe(0);
  });
});

describe('ručně nakreslené kabely', () => {
  const drawn = () => {
    const s = twoRooms();
    door(s);
    for (const f of ['F1', 'F2']) s.breaker(f);
    s.socket('Z1', [3000, 50], 'F1');
    s.socket('Z2', [7000, 50], 'F1');
    s.run(setCableBends({ deviceId: s.id('Z2'), kind: 'power', bends: [{ x: 7000, y: 1500 }] }));
    return s;
  };
  const shape = (p: Project, id: Id) => Object.values(p.cables).find((c) => c.deviceId === id);

  it('návrh je nemění, ale ohlásí; po vrácení uživatelem vedou koridorem', () => {
    const s = drawn();
    const plan = s.propose();
    expect(plan.drawnCables).toEqual([s.id('Z2')]);
    expect(codes(plan)).toContain('drawnCables');
    expect(plan.preview.cables).toEqual(s.p.cables);
    s.run(setCableFree({ deviceId: s.id('Z2'), kind: 'power', free: false }));
    const next = s.propose();
    expect(next.drawnCables).toEqual([]);
    expect(cable(next.preview, s.id('Z2')).status).toBe('route');
  });

  it('tvar zmizí, když uživatel prvek připojí jinam; jiný jistič téhož rozvaděče ho nechá', () => {
    const s = drawn();
    const to = (panelDeviceId: Id) => ({ kind: 'panelDevice', panelDeviceId, channel: 1 }) as const;
    s.run(connectDevice({ deviceId: s.id('Z2'), to: to(s.id('F2')) }));
    expect(shape(s.p, s.id('Z2'))?.free).toBe(true);
    s.run(connectDevice({ deviceId: s.id('Z2'), to: { kind: 'device', deviceId: s.id('Z1') } }));
    expect(shape(s.p, s.id('Z2'))).toBeUndefined();
  });

  it('tvar zmizí i se smazaným přístrojem, na kterém kabel končil', () => {
    const s = drawn();
    s.run(removePanelDevice({ id: s.id('F1') }));
    expect(shape(s.p, s.id('Z2'))).toBeUndefined();
  });
});

describe('vedení podle nastavení prvku', () => {
  const up = (s: ReturnType<typeof house>, ...keys: string[]) => {
    for (const k of keys) s.run(updateDevice({ id: s.id(k), cableEntry: 'ceilingConduit' }));
  };

  it('prvky s vedením stropem mají koridor ve stropě, mezi místnostmi dveřmi', () => {
    const s = twoRooms();
    door(s);
    s.socket('Z1', [3000, 50], null);
    s.socket('Z2', [7000, 50], null);
    up(s, 'Z1', 'Z2');
    s.set({ allowWalls: false });
    const plan = s.propose();
    expect(codes(plan)).not.toContain('floorBuildUpUnknown');
    expect(codes(plan)).not.toContain('noPath');
    const used = segments(plan.preview);
    expect(used.length).toBeGreaterThan(0);
    const count = floorWallCrossings(s.p, s.floorId);
    for (const { e, a, b } of used) {
      expect(e.laying).toBe('ceilingConduit');
      expect([a.zMm, b.zMm]).toEqual([2600, 2600]);
      expect(count(a, b)).toBe(0);
    }
    for (const k of ['Z1', 'Z2']) expect(cable(plan.preview, s.id(k)).status).toBe('route');
    s.apply(plan);
    expect(circuitRoutes(s.p, opts).totals).toEqual(circuitRoutes(plan.preview, opts).totals);
  });

  it('v jednom návrhu vede každý prvek svou rovinou a nastavení prvků se nezmění', () => {
    const s = room();
    for (const f of ['F1', 'F2']) s.breaker(f);
    s.socket('Z1', [5000, 50], 'F1');
    s.socket('Z2', [5000, 2950], 'F2');
    up(s, 'Z2');
    const plan = s.propose();
    const layings = (k: string) => [
      ...new Set(
        cable(plan.preview, s.id(k)).edgeIds.map((id) => plan.preview.routeEdges[id]!.laying),
      ),
    ];
    expect(layings('Z1')).toEqual(['floorConduit']);
    expect(layings('Z2')).toEqual(['ceilingConduit']);
    expect(plan.preview.devices).toEqual(s.p.devices);
  });
});

describe('koridory', () => {
  it('zásuvky všech obvodů na jedné stěně mají jediný koridor', () => {
    const s = room();
    for (let i = 1; i <= 4; i++) {
      s.breaker(`F${i}`);
      s.socket(`Z${i}`, [2000 + i * 1000, 50], `F${i}`);
      s.socket(`Y${i}`, [2400 + i * 1000, 50], `Z${i}`);
    }
    const plan = s.propose();
    expect(plan.added).toBe(1);
    const r = circuitRoutes(plan.preview, opts);
    expect(r.corridors[0]!.circuits).toHaveLength(4);
    expect(r.circuits.every((c) => c.missing === 0)).toBe(true);
    expect(r.totals.corridorMm).toBeCloseTo(5400, 0);
  });

  it('protější stěny v chodbě sdílí koridor, nevede podél obou', () => {
    const s = house([
      {
        points: [
          [0, 0],
          [8000, 0],
          [8000, 1200],
          [0, 1200],
        ],
        closed: true,
      },
    ]);
    for (const f of ['F1', 'F2']) s.breaker(f);
    s.socket('Z1', [6000, 50], 'F1');
    s.socket('Z2', [5000, 1150], 'F2');
    const plan = s.propose();
    expect(plan.added).toBe(1);
    for (const k of ['Z1', 'Z2']) expect(cable(plan.preview, s.id(k)).status).toBe('route');
  });

  it('koridor drží odstup od stěny, i když by ho zásuvka stáhla dál do místnosti', () => {
    const s = room();
    s.socket('Z1', [600, 50], null);
    s.socket('Z2', [1500, 2950], null);
    const down = segments(s.propose().preview).filter(({ a, b }) => Math.abs(a.y - b.y) > 1000);
    expect(down.map(({ a }) => a.x)).toEqual([250]);
  });

  it('úzkou chodbou vede rovně osou dveří a stropní trasa uživatele návrh neodkloní', () => {
    const s = house(
      [
        {
          points: [
            [0, 0],
            [9000, 0],
            [9000, 1200],
            [0, 1200],
          ],
          closed: true,
        },
        {
          points: [
            [2000, 0],
            [2000, 1200],
          ],
        },
        {
          points: [
            [7000, 0],
            [7000, 1200],
          ],
        },
      ],
      [50, 600],
    );
    for (const x of [2000, 7000])
      s.run(
        addOpening({
          wallId: Object.values(s.p.walls).find(
            (w) => s.p.wallNodes[w.startNode]!.x === x && s.p.wallNodes[w.endNode]!.x === x,
          )!.id,
          kind: 'door',
          offsetMm: 600,
          widthMm: 700,
          heightMm: 2000,
          sillMm: 0,
        }),
      );
    s.breaker('F1');
    s.socket('Z1', [8950, 600], 'F1');
    s.socket('Z2', [4000, 50], 'F1');
    s.run(
      addRoutePath({
        floorId: s.floorId,
        laying: 'tray',
        zMm: 2600,
        points: [
          { x: 200, y: 300 },
          { x: 8800, y: 300 },
        ],
      }),
    );
    const plan = s.propose();
    expect(plan.added).toBe(1);
    const r = circuitRoutes(plan.preview, opts);
    expect(r.totals.corridors).toBe(1);
    expect(r.circuits[0]!.missing).toBe(0);
    const tray = Object.keys(s.p.routeEdges)[0] as Id;
    expect(cable(plan.preview, s.id('Z2')).edgeIds).not.toContain(tray);
  });

  it('zásuvka uprostřed zamčeného koridoru nezaloží druhý vedle něj', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [5000, 50], 'F1');
    s.apply(s.propose());
    const id = Object.keys(s.p.routeEdges)[0] as Id;
    s.run(setRouteEdgeLocked({ id, locked: true }));
    s.socket('Z2', [3000, 50], 'F1');
    const plan = s.propose();
    expect(plan.added).toBe(0);
    expect(cable(plan.preview, s.id('Z2')).edgeIds).toEqual([id]);
  });
});

describe('více obvodů', () => {
  it('společná trasa nesvede propojení zásuvek kolem tří stěn pokoje', () => {
    const s = room();
    for (const f of ['A', 'B', 'C']) s.breaker(f);
    s.socket('A1', [3500, 50], 'A');
    s.socket('A2', [2000, 50], 'A1');
    s.socket('A3', [3100, 2950], 'A2');
    s.socket('B1', [7950, 2250], 'B');
    s.socket('B2', [7800, 50], 'B1');
    s.socket('B3', [7950, 1400], 'B2');
    s.socket('C1', [5200, 2950], 'C');
    s.run(setCableReserves({ boxMm: 100, panelMm: 500, pct: 10 }));
    const plan = s.propose();
    const c = cable(plan.preview, s.id('A3'));
    expect(c.status).toBe('route');
    expect(c.toDeviceId).toBe(s.id('A2'));
    // V půdorysu 1100 + 2900, dříve 13 300 přes protější konec pokoje.
    expect(c.pathMm + c.stubMm).toBeCloseTo(4000 + 2 * 300);
    expect(c.reserveMm).toBeCloseTo(2 * 100 + 460);
    expect(c.lengthMm).toBeCloseTo(5260);
    expect(cable(s.apply(plan), s.id('A3')).lengthMm).toBe(c.lengthMm);
    expect(cable(s.propose().preview, s.id('A3')).lengthMm).toBe(c.lengthMm);
  });

  it('po odebrání odboček nesmí krátký kabel u rohu zajíždět ke dveřím', () => {
    const s = twoRooms();
    door(s);
    s.run(detectFloorRooms({ floorId: s.floorId }));
    s.set({ mode: 'shortest' });
    s.breaker('F1');
    s.socket('Z1', [5200, 2950], 'F1');
    s.socket('Z2', [4050, 2450], 'Z1');
    s.run(setCableReserves({ boxMm: 0, panelMm: 0 }));
    const c = cable(s.propose().preview, s.id('Z2'));
    expect(c.status).toBe('route');
    expect(c.points.every((q) => q.y >= 2450)).toBe(true);
    expect(c.lengthMm).toBeCloseTo(1150 + 500 + 2 * 300);
  });

  it('při výběru odbočky porovná přívod rámečku i u vedlejší zásuvky', () => {
    const s = twoRooms();
    door(s);
    s.run(detectFloorRooms({ floorId: s.floorId }));
    s.set({ mode: 'shortest' });
    s.breaker('F1');
    s.socket('Z1', [5200, 2950], 'F1');
    s.socket('Z2', [4050, 2450], 'Z1');
    s.device('head', 'GEN-SP-6', [5200, 2950], 300);
    s.run(joinFrame({ deviceId: s.id('Z1'), targetId: s.id('head'), index: 1, pitchMm: 71 }));
    s.run(setCableReserves({ boxMm: 0, panelMm: 0 }));
    const c = cable(s.propose().preview, s.id('Z2'));
    expect(c.status).toBe('route');
    expect(c.points.every((q) => q.y >= 2450)).toBe(true);
    expect(c.lengthMm).toBeCloseTo(1150 + 500 + 2 * 300 + 71);
  });

  it('společné koridory: povolené se sdílí, zakázané se obejdou', () => {
    const s = room();
    for (const f of ['F1', 'F2']) s.breaker(f);
    s.socket('Z1', [5000, 50], 'F1');
    s.socket('Z2', [6000, 50], 'F2');
    const shared = circuitRoutes(s.propose().preview, opts);
    expect(shared.segments.some((x) => x.circuits.length === 2)).toBe(true);
    s.set({ sharedCorridors: false });
    const plan = s.propose();
    const apart = circuitRoutes(plan.preview, opts);
    const both = (r: typeof apart) =>
      r.segments.filter((x) => x.circuits.length === 2).reduce((n, x) => n + x.lenMm, 0);
    expect(both(apart)).toBeLessThan(both(shared));
  });

  it('náprava přetíženého svazku: nové trasy ho rozdělí a sedí s úplným výpočtem', () => {
    const s = room();
    s.run(setCableSizing({ offRouteCircuits: 1, powerFactor: 1 }));
    (
      [
        [1500, 2950],
        [7000, 2950],
        [7950, 1500],
        [50, 1500],
        [6000, 50],
        [3000, 2950],
      ] as Pt[]
    ).forEach((at, i) => {
      s.breaker(`F${i}`);
      s.run(updatePanelDevice({ id: s.id(`F${i}`), ratedCurrentA: 16, poles: 1 }));
      s.socket(`Z${i}`, at, `F${i}`);
    });
    s.apply(s.propose());
    const over = (p: Project) =>
      cableSizing(p, { ...opts, cables: cableTable(p, opts).rows }).rows.filter(
        (r) => r.load.status === 'over',
      ).length;
    const today = remedyState(s.p, cableTable(s.p, opts).rows, opts);
    expect(today.over).toBe(6);
    // jističe přidal uživatel, ty návrh nechá
    expect(today.remedies.every((r) => r.breaker.reason === 'breakerKept')).toBe(true);
    const setting = withoutSharedCorridors(s.p, s.ids);
    const routes = proposeRoutes(setting.project, { ...opts, ids: s.ids, routesOnly: true });
    const state = remedyState(routes.preview, cableTable(routes.preview, opts).rows, opts);
    const apart = { state, setting: setting.command, commands: routes.commands };
    for (const kind of ['section', 'split'] as const) {
      const choices = new Map(today.remedies.map((r) => [r.key, kind]));
      const plan = proposeCableRemedy(today, choices, { ...opts, ids: s.ids }, apart);
      expect(plan.after.over).toBe(over(plan.preview));
      expect(plan.after.over).toBe(0);
      expect(plan.split).toBe(kind === 'split');
    }
  });

  it('zásuvky různých obvodů nikdy nepropojí', () => {
    const s = room();
    for (const f of ['F1', 'F2']) s.breaker(f);
    s.socket('A1', [3000, 50], 'F1');
    s.socket('B1', [4000, 50], 'F2');
    s.socket('A2', [5000, 50], 'F1');
    s.socket('B2', [6000, 50], 'F2');
    s.set({ topology: 'chain' });
    const p = s.propose().preview;
    const labels = new Map(
      circuitRoutes(p, opts).circuits.map((c) => [c.label, [...c.circuit.outlets].sort()]),
    );
    expect([...labels.values()]).toEqual([
      [s.id('A1'), s.id('A2')].sort(),
      [s.id('B1'), s.id('B2')].sort(),
    ]);
  });

  it('režim minimum křížení nemá víc křížení než nejkratší trasa', () => {
    const s = room();
    for (const f of ['F1', 'F2', 'F3']) s.breaker(f);
    s.socket('Z1', [5000, 50], 'F1');
    s.socket('Z2', [5000, 2950], 'F2');
    s.socket('Z3', [7950, 1500], 'F3');
    s.set({ mode: 'shortest' });
    const short = circuitRoutes(s.propose().preview, opts);
    s.set({ mode: 'minCrossings' });
    const min = circuitRoutes(s.propose().preview, opts);
    expect(min.crossings.length).toBeLessThanOrEqual(short.crossings.length);
    expect(short.totals.cableMm).toBeLessThanOrEqual(min.totals.cableMm + 1);
  });
});

describe('křížení', () => {
  it('najde místo, kde se kabely dvou obvodů kříží; společný úsek křížení není', () => {
    const s = room();
    for (const f of ['F1', 'F2']) s.breaker(f);
    s.socket('Z1', [5000, 2950], 'F1');
    s.socket('Z2', [7950, 1500], 'F2');
    const draw = (points: Pt[]) =>
      s.run(
        addRoutePath({
          floorId: s.floorId,
          laying: 'floorConduit',
          zMm: 0,
          points: points.map(([x, y]) => ({ x, y })),
        }),
      );
    draw([
      [1000, 60],
      [5000, 60],
      [5000, 2940],
    ]);
    draw([
      [1000, 60],
      [1000, 1500],
      [7940, 1500],
    ]);
    const { crossings } = circuitRoutes(s.p, opts);
    expect(crossings).toHaveLength(1);
    expect(crossings[0]).toMatchObject({ x: 5000, y: 1500, circuits: ['R/F1', 'R/F2'] });
  });
});

describe('topologie zásuvek', () => {
  const four = (manual = false) => {
    const s = room();
    s.breaker('F1');
    // schválně špatné pořadí
    s.socket('Z1', [7000, 50], 'F1', { manual });
    s.socket('Z2', [3000, 50], 'Z1');
    s.socket('Z3', [6000, 50], 'Z2');
    s.socket('Z4', [4000, 50], 'Z3');
    return s;
  };
  const feeds = (p: Project) =>
    new Map(Object.values(p.connections).map((c) => [c.deviceId, c.to] as const));

  it('výchozí nastavení zapojení nemění', () => {
    const s = four();
    expect(s.propose().preview.connections).toEqual(s.p.connections);
  });

  it('průběžně: pořadí podle délky tras, kabelu je méně', () => {
    const s = four();
    const keep = circuitRoutes(s.propose().preview, opts).totals.cableMm;
    s.set({ topology: 'chain' });
    const plan = s.propose();
    const f = feeds(plan.preview);
    expect(f.get(s.id('Z2'))).toMatchObject({ kind: 'panelDevice' });
    expect(f.get(s.id('Z4'))).toMatchObject({ deviceId: s.id('Z2') });
    expect(f.get(s.id('Z3'))).toMatchObject({ deviceId: s.id('Z4') });
    expect(f.get(s.id('Z1'))).toMatchObject({ deviceId: s.id('Z3') });
    expect(circuitRoutes(plan.preview, opts).totals.cableMm).toBeLessThan(keep);
    s.apply(plan);
    expect(s.propose().commands.filter((c) => c.type !== 'route.applyNet')).toEqual([]);
  });

  it('paprskově: každá zásuvka z rozvaděče', () => {
    const s = four();
    s.set({ topology: 'star' });
    const f = feeds(s.propose().preview);
    expect([...f.values()].every((t) => t.kind === 'panelDevice')).toBe(true);
  });

  it('ruční připojení nepřepojí', () => {
    const s = four(true);
    s.set({ topology: 'chain' });
    const plan = s.propose();
    expect(codes(plan)).toContain('topologyLocked');
    expect(feeds(plan.preview).get(s.id('Z1'))).toEqual(feeds(s.p).get(s.id('Z1')));
  });
});

describe('materiál', () => {
  it('odliší geometrickou délku od kabelu se svislicemi a rezervou', () => {
    const s = room();
    s.breaker('F1');
    s.socket('Z1', [5000, 50], 'F1');
    s.apply(s.propose());
    s.run(setCableReserves({ boxMm: 0, panelMm: 0 }));
    const bare = circuitRoutes(s.p, opts).circuits[0]!;
    // zásuvka 300 mm a rozvaděč 1500 mm nad podlahou
    expect(bare.verticalMm).toBeCloseTo(1800, 0);
    expect(bare.cableMm).toBeCloseTo(4400 + 1800, 0);
    expect(bare.dropMm).toBeCloseTo(300 + 200, 0);
    s.run(setCableReserves({ pct: 10 }));
    const r = circuitRoutes(s.p, opts);
    expect(r.circuits[0]!.reserveMm).toBeCloseTo(620, 0);
    expect(r.circuits[0]!.cableMm).toBeCloseTo(6820, 0);
    expect(r.circuits[0]!.routeMm).toBeCloseTo(4400, 0);
    expect(r.totals.byType.reduce((n, t) => n + t.lengthMm, 0)).toBeCloseTo(r.totals.cableMm, 3);
    s.run(setCableReserves({ purchasePct: 20 }));
    const table = cableTable(s.p, opts);
    expect(table.rows[0]!.lengthMm).toBe(6820);
    expect(table.rows[0]!.purchaseMm).toBeCloseTo(8184, -1);
    expect(table.totals[0]!.purchaseMm).toBe(table.rows[0]!.purchaseMm);
    expect(() => s.run(setCableReserves({ pct: 120 }))).toThrow();
  });
});

describe('velikost úlohy', () => {
  it('dům s 60 zásuvkami navrhne do 5 s', () => {
    const s = house([
      {
        points: [
          [0, 0],
          [16000, 0],
          [16000, 10000],
          [0, 10000],
        ],
        closed: true,
      },
    ]);
    for (let i = 0; i < 6; i++) s.breaker(`F${i + 1}`);
    for (let i = 0; i < 60; i++) {
      const x = 1500 + (i % 30) * 470;
      s.socket(`Z${i}`, [x, i < 30 ? 50 : 9950], i % 10 === 0 ? `F${i / 10 + 1}` : `Z${i - 1}`);
    }
    const t = performance.now();
    const plan = s.propose();
    const ms = performance.now() - t;
    expect(codes(plan)).not.toContain('noPath');
    expect(ms).toBeLessThan(5000 * Number(process.env['ED_PERF_SCALE'] ?? '1'));
  });
});

it.each(['floorConduit', 'ceilingConduit'] as const)(
  'žaluzie pod překladem přes %s má na fasádě navíc jen kolmý prostup',
  (entry) => {
    const s = room();
    s.breaker('F1');
    s.run(
      addOpening({
        wallId: Object.values(s.p.walls)[0]!.id,
        kind: 'window',
        offsetMm: 5000,
        widthMm: 1600,
        heightMm: 1500,
        sillMm: 950,
        blindCode: 'r.01',
      }),
    );
    s.run(proposeBlinds({ floorId: s.floorId, catalogCode: 'GEN-ZAL-MOTOR' }));
    const id = Object.values(s.p.devices).find((d) => d.placement.kind === 'opening')!.id;
    s.run(updateDevice({ id, cableEntry: entry }));
    s.run(
      connectDevice({
        deviceId: id,
        to: { kind: 'panelDevice', panelDeviceId: s.id('F1'), channel: 1 },
      }),
    );
    const reference = cable(s.propose().preview, id);
    const placement = s.p.devices[id]!.placement;
    expect(reference.status).toBe('route');
    if (placement.kind !== 'opening') throw Error('Chybí vazba žaluzie na otvor');
    s.run(moveDevice({ id, placement: { ...placement, side: 'left' } }));
    const plan = s.propose();
    for (const p of [plan.preview, s.apply(plan)]) {
      const c = cable(p, id);
      expect(c.status).toBe('route');
      expect(c.points[0]).toMatchObject({ x: 5000, y: -50 });
      expect(c.points[1]).toMatchObject({ x: 5000, y: 50, zMm: c.points[0]!.zMm });
      expect(c.lengthMm).toBeCloseTo(reference.lengthMm! + 100);
      expect(c.points.slice(1).every((pt) => pt.y >= 49.99)).toBe(true);
      expect(circuitRoutes(p, opts).circuits.some((c) => c.missing)).toBe(false);
    }
    s.run(updateDevice({ id, heightMm: 2550 }));
    expect(cable(s.p, id).findings).toContain('lintelConflict');
  },
);
it('venkovní zásuvka na boční stěně má svislou drážku uvnitř i bez prostupů mezi místnostmi', () => {
  const s = room();
  s.breaker('F1');
  s.socket('A', [8050, 1500], 'F1');
  s.set({ allowWalls: false });
  const c = cable(s.apply(s.propose()), s.id('A'));
  expect(c.status).toBe('route');
  expect(c.points[0]).toMatchObject({ x: 8050, y: 1500, zMm: 300 });
  expect(c.points[1]).toMatchObject({ x: 7950, y: 1500, zMm: 300 });
  expect(c.points[2]).toMatchObject({ x: 7950, y: 1500 });
  expect(c.points[2]!.zMm).toBeLessThan(300);
});
it.each(['floorConduit', 'ceilingConduit'] as const)(
  'automatický návrh připojí žaluzii na líci překladu přes %s',
  (entry) => {
    const s = room();
    s.breaker('F1');
    s.run(
      addOpening({
        wallId: Object.values(s.p.walls)[0]!.id,
        kind: 'window',
        offsetMm: 5000,
        widthMm: 1600,
        heightMm: 1500,
        sillMm: 900,
        blindCode: 'r.01',
      }),
    );
    s.run(proposeBlinds({ floorId: s.floorId, catalogCode: 'GEN-ZAL-MOTOR' }));
    const id = Object.values(s.p.devices).find((d) => d.placement.kind === 'opening')!.id;
    s.run(updateDevice({ id, heightMm: 2450, cableEntry: entry }));
    s.run(
      connectDevice({
        deviceId: id,
        to: { kind: 'panelDevice', panelDeviceId: s.id('F1'), channel: 1 },
      }),
    );
    const plan = s.propose();
    for (const p of [plan.preview, s.apply(plan)]) {
      const c = cable(p, id);
      expect(c.findings).toContain('surfaceFeed');
      expect(c.points[1]).toMatchObject({ x: 5000, y: 70, zMm: 2450 });
      expect(c.points[2]!.y).toBe(70);
      expect(c.edgeIds.length).toBeGreaterThan(0);
      expect(c.status).toBe('route');
      expect(c.lengthMm).toBeGreaterThan(4000);
      expect(circuitRoutes(p, opts).circuits.some((c) => c.missing)).toBe(false);
    }
  },
);

it('KNX propojí rozvaděč, tlačítka a stropní PIR a respektuje ruční pořadí', () => {
  const s = room();
  const a = s.device('A', 'GEN-KNX-TL6', [2400, 50], 1100);
  const b = s.device('B', 'GEN-KNX-TL2', [7200, 2950], 1100);
  const pir = s.device('PIR', 'GEN-KNX-PIR', [3800, 1500], null);
  const plan = s.propose();
  expect(Object.keys(s.p.busLines)).toHaveLength(0);
  for (const p of [plan.preview, s.apply(plan)]) {
    const rows = circuitRoutes(p, opts).circuits;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ label: 'KNX 1.1', missing: 0 });
    expect(rows[0]!.cables).toHaveLength(3);
    for (const c of rows[0]!.cables) {
      expect(c.status).toBe('route');
      expect(c.cableType).toContain('EIB-YStY');
      expect(c.lengthMm).toBeGreaterThan(0);
      if ([c.deviceId, c.toDeviceId].includes(pir))
        expect(c.points.some((pt) => pt.zMm === 0)).toBe(false);
    }
  }
  const lineId = Object.values(s.p.busLines)[0]!.id;
  s.run(setBusLineOrder({ lineId, order: [b, pir, a] }));
  const next = s.apply(s.propose());
  const cables = routeAll(next, opts).filter((c) => c.kind === 'bus');
  expect(new Set(cables.map((c) => [c.toDeviceId, c.deviceId]))).toEqual(
    new Set([
      [s.id('R'), b],
      [b, pir],
      [pir, a],
    ]),
  );
  expect(cables.every((c) => c.status === 'route')).toBe(true);
});

it('ruční KNX vloží prvek mezi tlačítko a PIR a přežije automatický návrh', () => {
  const s = room();
  const a = s.device('A', 'GEN-KNX-TL6', [2400, 50], 1100);
  const pir = s.device('PIR', 'GEN-KNX-PIR', [3800, 1500], null);
  const b = s.device('B', 'GEN-KNX-TL2', [7200, 2950], 1100);
  const link = (id: Id, prev: Id) => {
    const plan = planBusLink(s.p, id, prev, itemOf, s.ids);
    if ('error' in plan) throw new Error(plan.error);
    for (const c of plan.commands) s.run(c);
  };
  link(a, s.id('R'));
  link(pir, a);
  link(b, a);
  expect(Object.values(s.p.busLines)[0]!.order).toEqual([a, b, pir]);
  const next = s.apply(s.propose());
  const cables = routeAll(next, opts).filter((c) => c.kind === 'bus');
  expect(cables).toHaveLength(3);
  expect(cables.every((c) => c.status === 'free' && c.lengthMm! > 0)).toBe(true);
  expect(cables.find((c) => c.deviceId === pir)?.toDeviceId).toBe(b);
  expect(planBusLink(next, b, b, itemOf, s.ids)).toHaveProperty('error');
});

it('dopad návrhu: délka před a po, jen dotčené kabely, projekt beze změny', () => {
  const s = room();
  s.breaker('F1');
  s.socket('Z1', [5000, 50], 'F1');
  s.socket('Z2', [6000, 50], 'F1');
  s.run(setCableFree({ deviceId: s.id('Z2'), kind: 'power', free: true }));
  const now = s.p;
  const before = routeAll(now, opts);
  const plan = s.propose();
  const after = routeAll(plan.preview, opts);
  const { list, beforeMm, afterMm } = cableChanges(before, after);
  const length = (cables: typeof before) =>
    cables.find((c) => c.deviceId === s.id('Z1'))?.lengthMm ?? null;
  // ručně vedený kabel návrh nemění, proto v seznamu není
  expect(list).toEqual([
    {
      deviceId: s.id('Z1'),
      kind: 'power',
      port: 0,
      beforeMm: length(before),
      afterMm: length(after),
    },
  ]);
  expect(afterMm - beforeMm).toBeCloseTo((length(after) ?? 0) - (length(before) ?? 0), 6);
  expect(s.p).toBe(now);
  // po přijetí už tentýž návrh nic nemění
  expect(cableChanges(after, routeAll(s.apply(plan), opts)).list).toEqual([]);
});

it('podrobnosti kabelu: konce, jištění, druh vedení a úseky dají délku bez rezervy', () => {
  const s = room();
  s.breaker('F1');
  s.socket('Z1', [5000, 50], 'F1');
  s.run(setCableReserves({ boxMm: 200, panelMm: 1000 }));
  const detail = (p: Project) => {
    const cables = cableTable(p, opts).rows;
    const row = cables.find((c) => c.deviceId === s.id('Z1'))!;
    const sizing = cableSizing(p, { ...opts, cables });
    return { row, ...cableDetail(p, row, { ...opts, voltageV: 230, cables }, sizing) };
  };
  expect(detail(s.p)).toMatchObject({ path: 'missing', parts: [], row: { lengthMm: null } });
  const straight = execute(
    s.p,
    setCableEntry({ deviceId: s.id('Z1'), kind: 'power', entry: 'floorConduit' }),
    { ids: s.ids, actor: 'user' },
  ).state;
  expect(detail(straight).path).toBe('direct');
  s.apply(s.propose());
  const d = detail(s.p);
  expect(d.path).toBe('named');
  expect(d.row).toMatchObject({ circuit: 'R/F1', to: 'R', reserveMm: 1200 });
  expect(d.sizing?.sectionMm2).toBe(2.5);
  expect(d.parts.some((x) => x.route !== null)).toBe(true);
  const sum = d.parts.reduce((n, x) => n + x.lengthMm, 0);
  expect(sum + d.row.reserveMm!).toBeCloseTo(d.row.lengthMm!, -1);
  s.run(setCableFree({ deviceId: s.id('Z1'), kind: 'power', free: true }));
  expect(detail(s.p).path).toBe('manual');
});

describe('datové kabely do racku', () => {
  const L: Pt[] = [
    [0, 0],
    [8000, 0],
    [8000, 4000],
    [0, 4000],
  ];
  const dataHouse = (withRack = true) => {
    const s = house([{ points: L, closed: true }]);
    const outlet = s.device('D1', 'GEN-DZ-2', [7000, 50], 300);
    if (withRack) {
      const deviceId = s.device('DR', 'GEN-DR', [3000, 50], 1500);
      s.run(createRack({ id: 'rack1' as Id, deviceId, label: 'DR1', heightU: 12 }));
    }
    return { s, outlet };
  };
  const data = (p: Project) => routeAll(p, opts).filter((c) => c.kind === 'data');

  it('nezapojenou zásuvku propojí do racku a kabely vede koridorem', () => {
    const { s, outlet } = dataHouse();
    expect(data(s.p)).toHaveLength(0);
    const plan = s.propose();
    expect(plan.connected).toBe(1);
    expect(plan.addedDevices.some((x) => x.startsWith('DR1/'))).toBe(true);
    const cables = data(plan.preview);
    expect(cables.map((c) => [c.deviceId, c.port])).toEqual([
      [outlet, 0],
      [outlet, 1],
    ]);
    for (const c of cables) {
      expect(c.status).toBe('route');
      expect(c.edgeIds.length).toBeGreaterThan(0);
      expect(c.lengthMm).toBeGreaterThan(4000);
    }
    expect(plan.warnings.map((w) => w.code)).toContain('dataCableTypeMissing');
    const row = circuitRoutes(plan.preview, opts).circuits.find((c) => c.label === 'DR1')!;
    expect(row).toMatchObject({ missing: 0 });
    expect(row.cables).toHaveLength(2);
    expect(row.circuit.outlets).toEqual([outlet]);
    expect(row.cableMm).toBeCloseTo(cables.reduce((n, c) => n + c.lengthMm!, 0));
  });

  it('opakovaný návrh nic nepřidá a ruční propojení nemění', () => {
    const { s, outlet } = dataHouse();
    const pp = 'pp-manual' as Id;
    s.run(addRackDevice({ id: pp, rackId: 'rack1' as Id, kind: 'patchPanel', ports: 24 }));
    s.run(linkPort({ deviceId: outlet, kind: 'data', port: 0, rackDeviceId: pp, rackPort: 7 }));
    const first = s.propose();
    const kept = Object.values(first.preview.portLinks).find((l) => l.port === 0)!;
    expect(kept).toMatchObject({ rackDeviceId: pp, rackPort: 7, origin: 'manual' });
    const again = proposeRoutes(first.preview, { ...opts, ids: createSeededIdGenerator(5) });
    expect(Object.keys(again.preview.portLinks)).toEqual(Object.keys(first.preview.portLinks));
    expect(data(again.preview).map((c) => c.lengthMm)).toEqual(
      data(first.preview).map((c) => c.lengthMm),
    );
  });

  it('samotné trasy volné porty jen ohlásí', () => {
    const { s, outlet } = dataHouse();
    const plan = proposeRoutes(s.p, {
      ...opts,
      ids: createSeededIdGenerator(5),
      routesOnly: true,
    });
    expect(plan.preview.portLinks).toEqual({});
    expect(plan.warnings).toContainEqual({
      code: 'portsUnlinked',
      params: { count: 2 },
      deviceIds: [outlet],
    });
  });

  it('bez racku řekne, kolik portů zůstane bez kabelu', () => {
    const { s } = dataHouse(false);
    const codes = s.propose().warnings.map((w) => w.code);
    expect(codes).toContain('noRack');
    expect(codes).not.toContain('portsUnlinked');
  });

  it('trasu jen pro silnoproud datový kabel nepoužije, společnou bez oddělení ohlásí', () => {
    const { s } = dataHouse();
    s.device('Z1', 'GEN-ZAS-1', [7500, 50], 300);
    const mixed = s.propose();
    expect(mixed.warnings.map((w) => w.code)).toContain('separationMissing');
    s.run(
      addRoutePath({
        floorId: s.floorId,
        laying: 'floorConduit',
        zMm: 0,
        points: [
          { x: 900, y: 250 },
          { x: 7600, y: 250 },
        ],
      }),
    );
    const drawn = Object.keys(s.p.routes)[0] as Id;
    s.run(setRouteDiscipline({ id: drawn, discipline: 'electrical' }));
    const { preview } = s.propose();
    const own = new Set(
      Object.values(preview.routeEdges).flatMap((e) => (e.routeId === drawn ? [e.id] : [])),
    );
    const cables = data(preview);
    expect(cables.every((c) => c.status === 'route')).toBe(true);
    expect(cables.some((c) => c.edgeIds.some((e) => own.has(e)))).toBe(false);
  });
});

describe('potrubí', () => {
  it('návrh kabelových tras automatické potrubí nemění', () => {
    const s = house([
      {
        points: [
          [0, 0],
          [8000, 0],
          [8000, 4000],
          [0, 4000],
        ],
        closed: true,
      },
    ]);
    s.breaker('F1');
    s.socket('Z1', [6000, 50], 'F1');
    const [a, b, routeId, edge] = [s.ids.next(), s.ids.next(), s.ids.next(), s.ids.next()];
    const at = { floorId: s.floorId, y: 2000, zMm: 0 };
    s.run(
      applyPipeNet({
        removeEdges: [],
        nodes: [
          { id: a, x: 1000, ...at },
          { id: b, x: 5000, ...at },
        ],
        routes: [{ id: routeId, discipline: 'water', medium: 'cold' }],
        edges: [{ id: edge, routeId, a, b, laying: 'floorConduit' }],
      }),
      'automation',
    );
    const { preview } = s.propose();
    expect(preview.routeEdges[edge]).toEqual(s.p.routeEdges[edge]);
    expect(Object.values(preview.cables).some((c) => JSON.stringify(c).includes(edge))).toBe(false);
  });
});
