import {
  type Command,
  type HeatSettings,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { addRoom, addWalls, updateWall } from '@ed/geometry';
import { beforeEach, describe, expect, it } from 'vitest';
import { heatLoss, setHeat, setRoomHeat } from './heat-loss';
import { assemblyU, defaultOuter } from './u-value';

const lambda = (values: Record<string, number>): HeatSettings['materials'] =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { lambda: v, source: 'test' }]));

describe('součinitel prostupu ze skladby', () => {
  // příklad: Uni Kassel, výpočet U nach DIN EN ISO 6946 (stěna s dřevěnými sloupky 10 %)
  const materials = lambda({
    SDK: 0.21,
    OSB: 0.13,
    dřevo: 0.13,
    izolace: 0.04,
    HWL: 0.093,
    om: 0.87,
  });
  const wall = {
    layers: [
      { material: 'SDK', thicknessMm: 12.5 },
      { material: 'OSB', thicknessMm: 16 },
      { material: 'izolace', thicknessMm: 140, bridge: { material: 'dřevo', pct: 10 } },
      { material: 'HWL', thicknessMm: 35 },
      { material: 'om', thicknessMm: 20 },
    ],
  };
  it('vrstva s výztuhou: průměr horní a dolní meze odporu souhlasí s příkladem', () => {
    const r = assemblyU(wall, materials, 'wall', 'air');
    [0.06, 0.123, 2.857, 0.376, 0.023].forEach((x, i) => expect(r.layers[i]).toBeCloseTo(x, 3));
    // R'T = 3,75, R''T = 3,61, RT = 3,68
    expect(1 / r.u!).toBeCloseTo(3.68, 2);
    expect(r.boundRatio).toBeCloseTo(3.75 / 3.61, 2);
    expect(r.thicknessMm).toBe(223.5);
  });
  it('stejnorodé vrstvy, vzduchová mezera a povrch podle okolí', () => {
    const one = { layers: [{ material: 'om', thicknessMm: 87 }] };
    expect(assemblyU(one, materials, 'wall', 'air').u).toBeCloseTo(1 / (0.13 + 0.1 + 0.04), 9);
    expect(assemblyU(one, materials, 'wall', 'room').u).toBeCloseTo(1 / (0.13 + 0.1 + 0.13), 9);
    expect(assemblyU(one, materials, 'floor', 'ground').u).toBeCloseTo(1 / (0.17 + 0.1), 9);
    expect(assemblyU(one, materials, 'ceiling', 'air').u).toBeCloseTo(1 / (0.1 + 0.1 + 0.04), 9);
    const gap = { layers: [{ material: 'mezera', thicknessMm: 40, r: 0.18 }, ...one.layers] };
    expect(assemblyU(gap, materials, 'wall', 'air').u).toBeCloseTo(1 / 0.45, 9);
  });
  it('bez vodivosti nic nedopočítá a řekne, čemu chybí', () => {
    const r = assemblyU(
      {
        layers: [
          { material: 'om', thicknessMm: 20 },
          { material: 'vata', thicknessMm: 100, bridge: { material: 'krokev', pct: 12 } },
          { material: 'vata', thicknessMm: 60 },
        ],
      },
      materials,
      'ceiling',
      'air',
    );
    expect(r.u).toBeNull();
    expect(r.missing).toEqual(['vata', 'krokev']);
    const stud = assemblyU(
      {
        layers: [{ material: 'om', thicknessMm: 20, bridge: { material: 'dřevo', pct: null } }],
      },
      materials,
      'wall',
      'air',
    );
    expect(stud).toMatchObject({ u: null, missing: [], missingShare: true });
    expect(assemblyU({ layers: [] }, materials, 'wall', 'air').u).toBeNull();
  });
});

describe('skladba v tepelných ztrátách', () => {
  let p: Project;
  let ids: ReturnType<typeof createSeededIdGenerator>;
  let floorId: Id;
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  const KEY = 'wall:exterior:300';
  const heat = (h: HeatSettings) => run(setHeat({ heat: { outdoorC: -12, ...h } }));
  const wallOf = () => heatLoss(p).rooms[0]!.surfaces.find((s) => s.key === KEY)!;
  const codes = () => heatLoss(p).issues.map((x) => [x.code, x.key, x.materials].filter(Boolean));

  beforeEach(() => {
    ids = createSeededIdGenerator(3);
    p = createProject({ name: 'Dům' }, ids);
    run(addFloor({ name: '1.NP', elevationMm: 0, clearHeightMm: 2600 }));
    floorId = p.floorOrder[0]!;
    run(
      addWalls({
        floorId,
        points: [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
          { x: 4000, y: 4000 },
          { x: 0, y: 4000 },
        ],
        closed: true,
        thicknessMm: 300,
        type: 'exterior',
      }),
    );
    run(
      addRoom({
        floorId,
        number: '1',
        name: 'Pokoj',
        type: 'room',
        boundary: { kind: 'auto', seed: { x: 2000, y: 2000 } },
      }),
    );
    run(setRoomHeat({ id: Object.keys(p.rooms)[0] as Id, heat: { tempC: 20, airM3h: 0 } }));
  });

  it('U stěny, podlahy a stropu se vyplní samo a ztráta je úplná', () => {
    const layers = [{ material: 'zdivo', thicknessMm: 300 }];
    heat({
      materials: lambda({ zdivo: 0.1 }),
      assemblies: {
        [KEY]: { layers },
        [`floor:${floorId}`]: { layers, otherC: 5 },
        [`ceiling:${floorId}`]: { layers },
      },
    });
    const [room] = heatLoss(p).rooms;
    const u = Object.fromEntries(room!.surfaces.map((s) => [s.key.split(':')[0], s]));
    expect(u['wall']).toMatchObject({ fromLayers: true });
    expect(u['wall']!.u).toBeCloseTo(1 / 3.17, 9);
    expect(u['floor']!.u).toBeCloseTo(1 / 3.17, 9); // zemina: 0,17 + 3 + 0
    expect(u['floor']!.otherC).toBe(5);
    expect(u['ceiling']!.u).toBeCloseTo(1 / 3.14, 9);
    expect(room!.totalW).toBeCloseTo(
      room!.surfaces.reduce((s, x) => s + x.areaM2 * x.u! * (20 - x.otherC!), 0),
      6,
    );
    expect(codes()).toEqual([]);
  });

  it('ruční U skladba nepřepíše a přirážka na mosty platí i pro skladbu', () => {
    const assemblies = { [KEY]: { layers: [{ material: 'zdivo', thicknessMm: 300 }] } };
    const materials = lambda({ zdivo: 0.1 });
    heat({ materials, assemblies, surfaces: { [KEY]: { u: 0.2, source: 'štítek' } } });
    expect(wallOf()).toMatchObject({ u: 0.2 });
    expect(wallOf().fromLayers).toBeUndefined();
    heat({ materials, assemblies, bridgeU: 0.05 });
    expect(wallOf().u).toBeCloseTo(1 / 3.17 + 0.05, 9);
  });

  it('bez zadání se vezmou vrstvy stěny z modelu; chybějící λ jmenuje', () => {
    for (const id of Object.keys(p.walls) as Id[])
      run(
        updateWall({
          id,
          layers: [
            { material: 'cihla', thicknessMm: 200 },
            { material: 'EPS', thicknessMm: 100 },
          ],
        }),
      );
    heat({ materials: lambda({ cihla: 0.2 }) });
    expect(wallOf().u).toBeNull();
    expect(codes()).toContainEqual(['noLambda', KEY, ['EPS']]);
    expect(codes()).not.toContainEqual(['noU', KEY]);
    heat({ materials: lambda({ cihla: 0.2, EPS: 0.04 }) });
    expect(wallOf().u).toBeCloseTo(1 / (0.17 + 1 + 2.5), 9);
  });

  it('co je za konstrukcí: zemina, vzduch a vytápěné podlaží', () => {
    run(addFloor({ name: '2.NP', elevationMm: 3000, clearHeightMm: 2600 }));
    const up = p.floorOrder[1]!;
    expect(defaultOuter(p, `floor:${floorId}`)).toBe('ground');
    expect(defaultOuter(p, `ceiling:${floorId}`)).toBe('room');
    expect(defaultOuter(p, `floor:${up}`)).toBe('room');
    expect(defaultOuter(p, `ceiling:${up}`)).toBe('air');
    expect(defaultOuter(p, KEY)).toBe('air');
  });
});
