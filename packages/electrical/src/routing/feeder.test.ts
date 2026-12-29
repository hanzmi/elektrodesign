import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { addRoutePath, placeDevice, updateDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import {
  setCableBends,
  setCableEntry,
  setCableReserves,
  setCableRoutes,
  setCableType,
} from '../cable-commands';
import {
  addPanelDevice,
  connectDevice,
  createPanel,
  updatePanel,
  updatePanelDevice,
} from '../connection-commands';
import { circuitTable } from '../panel/circuits';
import { setPanelFeed } from '../panel/commands';
import { panelDrawing } from '../panel/drawing';
import { proposeWiring } from '../proposal';
import { cableTable, circuitRoutes, proposeRoutes, routeAll, routeCable } from './index';

const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const opts = {
  itemOf: (c: string) => byCode.get(c) ?? null,
  profile: loadBuiltinProfile('CZ-2026-12'),
};

/** Rozvaděče RP a R2 devět metrů od sebe, v RP jističe FA1 a FA2. */
function setup() {
  const ids = createSeededIdGenerator(3);
  let p: Project = createProject({ name: 'P' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
  const floorId = p.floorOrder[0]!;
  const place = (code: string, x: number, y: number, heightMm: number) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'free', x, y, rotationDeg: 0 },
        mounting: 'wall',
        heightMm,
      }),
    );
    return id;
  };
  const panel = (label: string, x: number) => {
    const deviceId = place('GEN-RZV', x, 0, 1500);
    const id = ids.next();
    run(createPanel({ id, deviceId, label }));
    return { id, deviceId };
  };
  const rp = panel('RP', 0);
  const r2 = panel('R2', 9000);
  const breaker = (label: string) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId: rp.id, kind: 'breaker', label }));
    return id;
  };
  const fa1 = breaker('FA1');
  const fa2 = breaker('FA2');
  return {
    get p() {
      return p;
    },
    run,
    place,
    rp,
    r2,
    fa1,
    fa2,
    /** Chránička v základové desce mezi rozvaděči; vrátí trasu. */
    conduit: (y = 0): Id => {
      const before = new Set(Object.keys(p.routes));
      run(
        addRoutePath({
          floorId,
          laying: 'floorConduit',
          zMm: -600,
          points: [
            { x: 0, y },
            { x: 9000, y },
          ],
        }),
      );
      return Object.keys(p.routes).find((r) => !before.has(r)) as Id;
    },
    propose: () => proposeRoutes(p, { ...opts, ids: createSeededIdGenerator(9) }),
    feeder: () => routeCable(p, opts, r2.deviceId, 'power'),
  };
}

describe('přívod podružného rozvaděče', () => {
  it('bez napájení kabel není, po zadání vývodu vede k nadřazenému rozvaděči', () => {
    const s = setup();
    expect(s.feeder()).toBeNull();
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: s.fa2 }));
    expect(s.feeder()).toMatchObject({
      deviceId: s.r2.deviceId,
      toDeviceId: s.rp.deviceId,
      toPanel: true,
      status: 'noRoute',
      cableType: null,
    });
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: null }));
    expect(s.feeder()).toBeNull();
  });

  it('z volně stojícího pilíře jde chráničkou k rozvaděči, pilíř má výšku 0', () => {
    const s = setup();
    const pillar = 'pilir' as Id;
    s.run(
      placeDevice({
        id: pillar,
        floorId: s.p.floorOrder[0]!,
        catalogCode: 'GEN-RE-PILIR',
        placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
        mounting: 'floor',
        heightMm: null,
      }),
    );
    const re = 'panel-re' as Id;
    s.run(createPanel({ id: re, deviceId: pillar, label: 'RE' }));
    const fa = 'jistic-re' as Id;
    s.run(addPanelDevice({ id: fa, panelId: re, kind: 'breaker', label: 'FA0' }));
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: fa }));
    s.run(setCableReserves({ boxMm: 0, panelMm: 0 }));
    s.conduit();
    const c = s.feeder()!;
    expect(c).toMatchObject({ toDeviceId: pillar, status: 'route' });
    // 9 000 mm chráničkou, 600 mm z pilíře dolů a 2 100 mm nahoru do rozvaděče ve výšce 1 500
    expect(c.points.at(-1)).toMatchObject({ x: 0, y: 0, zMm: 0 });
    expect(c.lengthMm).toBeCloseTo(11700, 0);
  });

  it('jde chráničkou v desce, délka má svislice a rezervu v obou rozvaděčích', () => {
    const s = setup();
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: s.fa2 }));
    const route = s.conduit();
    s.run(setCableReserves({ boxMm: 100, panelMm: 1000 }));
    const c = s.feeder()!;
    expect(c.status).toBe('route');
    expect(c.edgeIds).toHaveLength(1);
    expect(c.reserveMm).toBe(2000);
    expect(c.lengthMm).toBe(9000 + 2 * 2100 + 2000);
    // rezerva krabice se přívodu netýká
    s.run(setCableReserves({ boxMm: null, panelMm: 1000 }));
    expect(s.feeder()!.findings).not.toContain('reservesMissing');
    // volba konkrétní chráničky
    const second = s.conduit(200);
    s.run(setCableRoutes({ deviceId: s.r2.deviceId, kind: 'power', viaRoutes: [second] }));
    const on = (r: Id) => s.feeder()!.edgeIds.some((e) => s.p.routeEdges[e]!.routeId === r);
    expect([on(route), on(second)]).toEqual([false, true]);
  });

  it('typ je podle kabelu vývodu, uživatel ho může přepsat', () => {
    const s = setup();
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: s.fa2 }));
    expect(s.feeder()!.findings).toContain('typeUnknown');
    s.run(updatePanelDevice({ id: s.fa2, feederCable: 'CYKY-J 5×10' }));
    expect(s.feeder()!.cableType).toBe('CYKY-J 5×10');
    s.run(setCableType({ deviceId: s.r2.deviceId, kind: 'power', cableType: 'CYKY-J 5×16' }));
    expect(s.feeder()!.cableType).toBe('CYKY-J 5×16');
  });

  it('je v kabelové tabulce i v tabulce obvodů nadřazeného rozvaděče', () => {
    const s = setup();
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: s.fa2 }));
    s.run(setCableType({ deviceId: s.r2.deviceId, kind: 'power', cableType: 'CYKY-J 5×10' }));
    s.conduit();
    const { rows } = cableTable(s.p, opts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'R2', from: 'R2', to: 'RP', circuit: 'RP/FA2' });
    const table = circuitTable(s.p, s.rp.id, {
      itemOf: opts.itemOf,
      voltageV: 230,
      cables: rows,
    });
    expect(table.find((r) => r.circuit === 'RP/FA2')).toMatchObject({
      cableTypes: ['CYKY-J 5×10'],
      lengthMm: rows[0]!.lengthMm,
    });
  });

  it('schéma má zvolený kabel na obou koncích a u vývodu podružný rozvaděč', () => {
    const s = setup();
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: s.fa2 }));
    s.run(setCableType({ deviceId: s.r2.deviceId, kind: 'power', cableType: 'CYKY-J 5×10' }));
    const textsOf = (panelId: Id) =>
      panelDrawing(
        s.p,
        panelId,
        circuitTable(s.p, panelId, {
          itemOf: opts.itemOf,
          voltageV: 230,
          cables: cableTable(s.p, opts).rows,
        }),
        (k) => k,
        { date: '' },
      ).sheets.flatMap((x) => x.items.flatMap((i) => (i.kind === 'text' ? [i.text] : [])));
    expect(textsOf(s.r2.id)).toContain('CYKY-J 5×10');
    const parent = textsOf(s.rp.id);
    expect(parent).toEqual(expect.arrayContaining(['CYKY-J 5×10', 'R2']));
  });

  it('návrh tras ho vede nakreslenou chráničkou a chráničku nemění', () => {
    const s = setup();
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: s.fa2 }));
    const route = s.conduit();
    const edge = Object.values(s.p.routeEdges).find((e) => e.routeId === route)!;
    const plan = s.propose();
    expect(plan.preview.routeEdges[edge.id]).toEqual(edge);
    const r = circuitRoutes(plan.preview, opts);
    expect(r.circuits.map((c) => [c.label, c.missing])).toEqual([['RP/FA2', 0]]);
    const c = routeCable(plan.preview, opts, s.r2.deviceId, 'power')!;
    expect([c.status, c.edgeIds]).toEqual(['route', [edge.id]]);
  });

  it('bez zadaného jističe kabel je, návrh na chybějící jistič upozorní', () => {
    const s = setup();
    s.run(updatePanel({ id: s.r2.id, fedFrom: s.rp.id }));
    s.conduit();
    expect(s.feeder()!.status).toBe('route');
    expect(cableTable(s.p, opts).rows[0]!.circuit).toBe('–');
    expect(s.propose().warnings).toContainEqual({
      code: 'feederNoBreaker',
      params: { panels: 'R2' },
      deviceIds: [expect.any(String)],
    });
  });

  it('jistič přívodu nedostane zásuvky a zásuvka se nepřipojí na rozvaděč', () => {
    const s = setup();
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: s.fa1 }));
    const z = s.place('GEN-ZAS-1', 1000, 300, 300);
    const to = { kind: 'panelDevice', panelDeviceId: s.fa2, channel: 1 };
    const wired = proposeWiring(s.p, { ...opts, ids: createSeededIdGenerator(8) }).preview;
    for (const p of [wired, s.propose().preview])
      expect(Object.values(p.connections).map((c) => [c.deviceId, c.to])).toEqual([[z, to]]);
  });

  it('po přepojení na jiný rozvaděč nakreslený tvar zmizí, na jiný jistič téhož zůstane', () => {
    const s = setup();
    const shape = () => Object.values(s.p.cables).map((c) => c.bends.length);
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: s.fa1 }));
    s.run(setCableBends({ deviceId: s.r2.deviceId, kind: 'power', bends: [{ x: 4000, y: 900 }] }));
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: s.fa2 }));
    expect(shape()).toEqual([1]);
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: null }));
    expect(shape()).toEqual([]);
  });

  it('chráničku najde i pod bližšími trasami a přes vedení stropem u rozvaděče', () => {
    const s = setup();
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: s.fa2 }));
    const floorId = s.p.floorOrder[0]!;
    // u RP končí několik tras, které k R2 nevedou a jsou blíž než chránička
    for (let i = 0; i < 8; i++)
      s.run(
        addRoutePath({
          floorId,
          laying: 'floorConduit',
          zMm: 0,
          points: [
            { x: 0, y: 10 * i },
            { x: -2000, y: 10 * i },
          ],
        }),
      );
    const route = s.conduit();
    const on = (id: Id, kind: 'power') =>
      routeCable(s.p, opts, id, kind)!.edgeIds.map((e) => s.p.routeEdges[e]!.routeId);
    expect(on(s.r2.deviceId, 'power')).toEqual([route]);
    s.run(updateDevice({ id: s.rp.deviceId, cableEntry: 'ceilingConduit' }));
    expect(on(s.r2.deviceId, 'power')).toEqual([route]);

    // kabel prvku, kterému uživatel chráničku výslovně zvolí
    const z = s.place('GEN-ZAS-1', 8800, 300, 300);
    s.run(updateDevice({ id: z, cableEntry: 'ceilingConduit' }));
    s.run(
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId: s.fa1, channel: 1 } }),
    );
    s.run(setCableRoutes({ deviceId: z, kind: 'power', viaRoutes: [route] }));
    expect(on(z, 'power')).toEqual([route]);
    // vedení zvolené přímo u kabelu platí dál
    s.run(setCableEntry({ deviceId: z, kind: 'power', entry: 'ceilingConduit' }));
    expect(routeCable(s.p, opts, z, 'power')!.status).toBe('noRoute');
  });

  it('kabely prvků se nezmění', () => {
    const s = setup();
    const z = s.place('GEN-ZAS-1', 500, 300, 300);
    s.run(
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId: s.fa1, channel: 1 } }),
    );
    s.conduit();
    const before = routeCable(s.p, opts, z, 'power');
    s.run(setPanelFeed({ panelId: s.r2.id, feedDeviceId: s.fa2 }));
    expect(routeCable(s.p, opts, z, 'power')).toEqual(before);
    expect(routeAll(s.p, opts)).toHaveLength(2);
  });
});
