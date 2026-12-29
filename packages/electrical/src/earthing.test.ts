import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type EarthingSettings,
  type Id,
  type PipeMedium,
  type Project,
  type UnitKind,
  CommandError,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import {
  addRoom,
  addRoutePath,
  addWalls,
  approvePassage,
  placeDevice,
  savePassage,
  setRouteDiscipline,
} from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { earthingQuantities, saveUnit, serviceReport, setEarthing } from '@ed/services';
import { beforeEach, describe, expect, it } from 'vitest';
import { addPanelDevice, createPanel, updatePanel } from './connection-commands';
import { earthingReport } from './earthing';
import { projectBom } from './project-bom';
import { setDeviceProtection } from './protection';
import { cableTable } from './routing';
import { spaceCheck } from './routing/space-check';

const base = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (code: string) => base.get(code) ?? null;
type P2 = [number, number];
type P3 = [number, number, number];

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
const run = (c: Command, actor: 'user' | 'automation' = 'user') =>
  (p = execute(p, c, { ids, actor }).state);
const report = () => earthingReport(p, itemOf);
const codes = () =>
  report()
    .issues.map((x) => x.code)
    .sort();
const nodeAt = ([x, y, z]: P3) =>
  Object.values(p.routeNodes).find((n) => n.x === x && n.y === y && n.zMm === z)?.id;

/** Vodič bodem po bodu; výšku mění svislý úsek mezi dvěma uzly. */
function wire(medium: PipeMedium | null, points: P3[], material: string | null = 'FeZn 30 × 4') {
  let routeId: Id | undefined;
  for (let i = 0; i + 1 < points.length; i++) {
    const known = new Set(Object.keys(p.routes));
    const ends = [points[i]!, points[i + 1]!];
    const missing = ends.filter((q) => !nodeAt(q));
    if (missing.length === 2 && ends[0]![2] !== ends[1]![2]) throw new Error('nejdřív uzel');
    run(
      addRoutePath({
        floorId,
        points: ends.map((q) => {
          const nodeId = nodeAt(q);
          return nodeId ? { nodeId } : { x: q[0], y: q[1] };
        }),
        laying: 'floorConduit',
        zMm: (missing[0] ?? ends[0]!)[2],
        ...(routeId && { routeId }),
      }),
    );
    routeId ??= Object.keys(p.routes).find((x) => !known.has(x)) as Id;
  }
  run(setRouteDiscipline({ id: routeId!, discipline: 'earthing', medium, material }));
  return routeId!;
}
function device(catalogCode: string, x: number, y: number) {
  const id = ids.next();
  run(
    placeDevice({
      id,
      floorId,
      catalogCode,
      placement: { kind: 'free', x, y, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 300,
    }),
  );
  return id;
}
const unit = (kind: UnitKind, x: number, y: number) =>
  run(saveUnit({ floorId, x, y, kind, name: '' }));
function mainPanel(x: number, y: number) {
  const id = ids.next();
  run(createPanel({ id, deviceId: device('GEN-RZV', x, y), label: 'RH' }));
  return id;
}
const spd = (panelId: Id, type: 'T1+T2' | 'T2' | null) => {
  const id = ids.next();
  run(addPanelDevice({ id, panelId, kind: 'spd' }));
  if (type)
    run(
      setDeviceProtection({
        panelDeviceId: id,
        changes: { spd: { type, maxFuseA: null, isccrKa: null, fuseA: null, source: null } },
      }),
    );
  return id;
};
const settings = (x: EarthingSettings) => run(setEarthing({ earthing: x }));

/**
 * Referenční dům 12 × 8 m: obvodový zemnič v hloubce 0,8 m, jímací vedení po obvodu ve 3 m, čtyři
 * svody v rozích a přípojnice u rozvaděče.
 */
const [L, W, LOW, TOP] = [12000, 8000, -800, 3000];
function house({ downs = [0, 1, 2, 3] } = {}) {
  const corners = [
    [0, 0],
    [L, 0],
    [L, W],
    [0, W],
  ] as const;
  const loop = (z: number) => [...corners, corners[0]].map(([x, y]): P3 => [x, y, z]);
  wire('electrode', loop(LOW));
  wire('airTermination', loop(TOP), 'AlMgSi 8 mm');
  for (const i of downs) {
    const [x, y] = corners[i]!;
    wire(
      'downConductor',
      [
        [x, y, LOW],
        [x, y, TOP],
      ],
      'AlMgSi 8 mm',
    );
    unit('testJoint', x, y);
  }
  // vývod ze zemniče k přípojnici, od ní pospojování k rozvaděči a k vodě
  wire('electrode', [
    [0, 0, LOW],
    [1000, 1000, LOW],
  ]);
  device('GEN-MET', 1000, 1000);
  wire(
    'bonding',
    [
      [1000, 1000, LOW],
      [3000, 1000, LOW],
      [3000, 4000, LOW],
    ],
    'CYA 16',
  );
  device('GEN-POSP', 3000, 4000);
  return mainPanel(3000, 1000);
}

beforeEach(() => {
  ids = createSeededIdGenerator(98);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: '1.NP', elevationMm: 0, clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
});

describe('uzemnění a hromosvod', () => {
  it('prázdná stavba nehlásí nic a řekne, co není rozhodnuto', () => {
    expect(report()).toMatchObject({ issues: [], gaps: ['lps'], downs: [] });
  });

  it('referenční dům: vše spojené, rozestupy po obvodovém zemniči, délky', () => {
    spd(house(), 'T1+T2');
    settings({
      lps: true,
      lpsSource: 'analýza rizika',
      minDowns: 4,
      maxSpacingM: 12,
      maxOhm: 10,
      limitsSource: 'projektant',
      measuredOhm: 4.2,
      measuredBy: 'revize',
    });
    const r = report();
    expect(r.issues).toEqual([]);
    expect(r.gaps).toEqual([]);
    expect(r.downs.map((d) => d.nextM).sort((a, b) => a! - b!)).toEqual([8, 8, 12, 12]);
    expect(r.downs.every((d) => d.air && d.earth && d.joint && d.lengthM === 3.8)).toBe(true);
    expect(r.lengthsM.airTermination).toBe(40);
    expect(r.lengthsM.electrode).toBeCloseTo(40 + Math.SQRT2);
    expect(r.panels).toEqual([
      expect.objectContaining({ label: 'RH', connected: true, spdTypes: ['T1+T2'] }),
    ]);
    expect(r.bonds.map((b) => b.connected)).toEqual([true]);
  });

  it('meze porovná jen se zadanou hodnotou', () => {
    spd(house({ downs: [0, 2] }), 'T1+T2');
    settings({ lps: true });
    expect(codes()).toEqual([]);
    expect(report().gaps).toEqual([
      'lpsSource',
      'minDowns',
      'maxSpacingM',
      'maxOhm',
      'measuredOhm',
    ]);
    settings({ lps: true, minDowns: 4, maxSpacingM: 15, maxOhm: 5, measuredOhm: 8 });
    expect(codes()).toEqual(['downsFew', 'ohmOver', 'spacingOver', 'spacingOver']);
    expect(report().issues.find((x) => x.code === 'spacingOver')).toMatchObject({
      value: 20,
      limit: 15,
    });
    expect(report().gaps).toEqual(['lpsSource', 'limitsSource', 'measuredBy']);
  });

  it('bez uzavřeného vedení rozestup neurčí', () => {
    wire('electrode', [
      [0, 0, 0],
      [5000, 0, 0],
    ]);
    wire('airTermination', [
      [0, 0, TOP],
      [5000, 0, TOP],
    ]);
    wire('downConductor', [
      [0, 0, 0],
      [0, 0, TOP],
    ]);
    settings({ lps: true, maxSpacingM: 10 });
    expect(codes()).toContain('spacingUnknown');
    expect(report().downs[0]!.nextM).toBeNull();
  });

  /** Dům 18 × 9 m s příčnými spoji a garáž 6 × 8 m, propojené dvěma pásky ve výkopu. */
  function twoBuildings({ rooms = [] as P2[] } = {}) {
    const z = -1400;
    const path = (...points: P2[]) =>
      wire(
        'electrode',
        points.map(([x, y]): P3 => [x, y, z]),
      );
    // body, kde se vedení větví, musí být uzly obvodu
    path([0, 0], [3000, 0], [6000, 0], [9000, 0], [15000, 0], [18000, 0], [18000, 9000]);
    path([18000, 9000], [15000, 9000], [9000, 9000], [3000, 9000], [0, 9000], [0, 0]);
    path([3000, 0], [3000, 9000]);
    path([9000, 0], [9000, 9000]);
    path([-3000, -2000], [3000, -2000], [3000, -10000], [-3000, -10000], [-3000, -2000]);
    path([0, 0], [-3000, -2000]);
    path([6000, 0], [3000, -2000]);
    const ends: P2[] = [
      [0, 0],
      [15000, 0],
      [15000, 9000],
      [0, 9000],
      [-3000, -2000],
      [3000, -10000],
    ];
    for (const [x, y] of ends) {
      // svod vede k zemniči odbočkou
      wire('electrode', [
        [x, y, z],
        [x + 100, y + 50, z],
      ]);
      wire('downConductor', [
        [x + 100, y + 50, z],
        [x + 100, y + 50, TOP],
      ]);
    }
    for (const [x, y] of rooms)
      run(
        addRoom({
          floorId,
          number: `${x}`,
          name: 'místnost',
          type: 'room',
          boundary: {
            kind: 'manual',
            polygon: [
              { x, y },
              { x: x + 2000, y },
              { x: x + 2000, y: y + 2000 },
              { x, y: y + 2000 },
            ],
          },
        }),
      );
    settings({ lps: true, maxSpacingM: 15 });
    return report().downs.map((d) => d.nextM);
  }
  const sorted = (x: (number | null)[]) =>
    x.map((v) => v && Math.round(v * 10) / 10).sort((a, b) => a! - b!);

  it('dům a garáž se společným zemničem: rozestup po obvodu každé budovy', () => {
    // dům: 15 + 15 (kolem rohů 3 + 9 + 3) + 15 + 9, garáž: polovina a polovina obvodu 28 m
    const next = twoBuildings({
      rooms: [
        [500, 500],
        [4000, 500],
        [10000, 500],
        [-1000, -8000],
      ],
    });
    expect(sorted(next)).toEqual([9, 14, 14, 15, 15, 15]);
    expect(codes()).not.toContain('spacingUnknown');
    expect(codes()).not.toContain('spacingOver');
  });

  it('oko domu bez zakreslené místnosti obvod nezkrátí', () => {
    const next = twoBuildings({
      rooms: [
        [4000, 500],
        [-1000, -8000],
      ],
    });
    expect(sorted(next)).toEqual([9, 14, 14, 15, 15, 15]);
  });

  it('elektroměrový rozvaděč jen napájí: SPD a přípojnice se hledají až za ním', () => {
    const inner = house();
    spd(inner, 'T1+T2');
    const meter = ids.next();
    run(createPanel({ id: meter, deviceId: device('GEN-RZV', 20000, 1000), label: 'RE' }));
    run(updatePanel({ id: inner, fedFrom: meter }));
    settings({ lps: true });
    expect(report().panels.map((x) => x.label)).toEqual(['RH']);
    expect(codes()).toEqual([]);
    // s vlastní přepěťovou ochranou už hlavní je
    spd(meter, 'T2');
    expect(codes()).toEqual(['panelOpen', 'spdNotT1']);
  });

  it('rozpojené části soustavy ohlásí s místem', () => {
    wire('airTermination', [
      [0, 0, TOP],
      [5000, 0, TOP],
    ]);
    wire('downConductor', [
      [9000, 0, 0],
      [9000, 3000, 0],
    ]);
    unit('earthRod', 20000, 0);
    unit('testJoint', 20000, 0);
    const met = device('GEN-MET', 15000, 0);
    device('GEN-POSP', 15000, 5000);
    mainPanel(16000, 0);
    settings({ lps: true });
    expect(codes()).toEqual(
      [
        'airNoDown',
        'bondOpen',
        'downNoAir',
        'downNoEarth',
        'downNoJoint',
        'electrodeMissing',
        'jointOpen',
        'metOpen',
        'panelOpen',
        'rodOpen',
        'spdMissing',
      ].sort(),
    );
    expect(report().issues.find((x) => x.code === 'metOpen')).toMatchObject({
      deviceId: met,
      at: { floorId, x: 15000, y: 0 },
    });
  });

  it('SPD: chybějící typ je neúplný údaj, jiný typ k posouzení', () => {
    const panel = house();
    settings({ lps: true });
    expect(codes()).toEqual(['spdMissing']);
    const id = spd(panel, null);
    expect(codes()).toEqual(['spdNoType']);
    run(
      setDeviceProtection({
        panelDeviceId: id,
        changes: { spd: { type: 'T2', maxFuseA: null, isccrKa: null, fuseA: null, source: null } },
      }),
    );
    expect(codes()).toEqual(['spdNotT1']);
  });

  it('rozhodnutí a výkres si nesmí odporovat', () => {
    settings({ lps: true });
    expect(codes()).toEqual(['airMissing', 'electrodeMissing', 'metMissing']);
    house();
    settings({ lps: false });
    expect(codes()).toContain('airUnwanted');
  });

  it('vedení bez účelu a materiálu ohlásí jednou za trasu', () => {
    wire(
      null,
      [
        [0, 0, 0],
        [1000, 0, 0],
        [2000, 0, 0],
      ],
      null,
    );
    expect(codes().filter((x) => x.startsWith('no'))).toEqual(['noMaterial', 'noMedium']);
  });

  it('výkaz: vodiče podle účelu a materiálu v elektro, potrubí o nich neví', () => {
    house();
    const rows = earthingQuantities(p);
    expect(
      rows.map((r) => [r.medium ?? r.kind, r.material ?? null, Math.round(r.qty * 10) / 10]),
    ).toEqual(
      expect.arrayContaining([
        ['electrode', 'FeZn 30 × 4', 41.4],
        ['airTermination', 'AlMgSi 8 mm', 40],
        ['downConductor', 'AlMgSi 8 mm', 15.2],
        ['bonding', 'CYA 16', 5],
        ['testJoint', null, 4],
      ]),
    );
    const bom = projectBom(
      p,
      DEFAULT_CATALOG_CZ,
      cableTable(p, { itemOf, profile: loadBuiltinProfile('CZ-2026-12') }),
    );
    const own = bom.lines.filter((l) => l.spec.group === 'pipe' || l.spec.group === 'unit');
    expect(own).toHaveLength(5);
    expect(new Set(own.map((l) => l.trade))).toEqual(new Set(['electrical']));
    expect(serviceReport(p)).toMatchObject({ edges: [], fittings: [], issues: [] });
  });

  it('vodič stěnou chce prostup jako ostatní vedení', () => {
    run(
      addWalls({
        floorId,
        points: [
          { x: 5000, y: 0 },
          { x: 5000, y: 4000 },
        ],
        thicknessMm: 300,
        heightMm: 2600,
      }),
    );
    const routeId = wire('bonding', [
      [4000, 2000, 300],
      [6000, 2000, 300],
    ]);
    const item = () => spaceCheck(p, []).items.find((x) => x.routeIds.includes(routeId))!;
    expect(item()).toMatchObject({ kind: 'wall', state: 'open' });
    run(
      savePassage({
        name: 'PP',
        floorId,
        x: item().x,
        y: item().y,
        zMm: 300,
        shape: 'round',
        widthMm: 40,
        heightMm: 40,
      }),
    );
    expect(item().state).toBe('planned');
    const id = Object.keys(p.passages)[0] as Id;
    run(approvePassage({ id, approval: { by: 'statik', on: '2026-12-29' } }));
    expect(item().state).toBe('approved');
  });

  it('příkaz odmítne neplatné hodnoty a null zadání smaže', () => {
    expect(() => settings({ maxOhm: -1 })).toThrow(CommandError);
    settings({ maxOhm: 5 });
    run(setEarthing({ earthing: null }));
    expect(p.earthing).toBeUndefined();
  });

  it('jiná profese materiál vodiče nedrží', () => {
    const id = wire('bonding', [
      [0, 0, 0],
      [1000, 0, 0],
    ]);
    expect(p.routes[id]).toMatchObject({ medium: 'bonding', material: 'FeZn 30 × 4' });
    run(setRouteDiscipline({ id, discipline: 'water' }));
    expect(p.routes[id]).not.toHaveProperty('material');
    expect(p.routes[id]).not.toHaveProperty('medium');
  });
});
