import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type CableSizingSettings,
  type Command,
  type Id,
  type Project,
  DEFAULT_CABLE_SIZING,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { addRoutePath, placeDevice, updateDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import { setCableReserves, setCableType } from './cable-commands';
import {
  cableMake,
  cableSizing,
  cableSizingSettings,
  setCableSizing,
  voltageDropV,
} from './cable-sizing';
import {
  addPanelDevice,
  connectDevice,
  createPanel,
  updatePanelDevice,
} from './connection-commands';
import { collectFindings } from './findings';
import { setPanelFeed } from './panel/commands';
import { type CableRow, cableTable } from './routing';
import { setLedMaxDrop } from './led';
import { setRuleOverride } from './wiring-commands';

const base = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
/** Testovací příkony, ne hodnoty z normy. */
const watts: Record<string, number> = { 'GEN-ZAS-1': 3000, 'GEN-ZAS400-16': 11000 };
const itemOf = (code: string): CatalogItem | null => {
  const i = base.get(code) ?? null;
  return i?.electrical && watts[code]
    ? { ...i, electrical: { ...i.electrical, powerW: watts[code] } }
    : i;
};
const profile = loadBuiltinProfile('CZ-2026-12');

/** Smyšlené tabulky pro test, záměrně kulatá čísla. */
const TABLES: Partial<CableSizingSettings> = {
  powerFactor: 1,
  methods: { floorConduit: 'X', wallChase: 'Y' },
  ampacity: [
    { method: 'X', material: 'Cu', insulation: 'PVC', loadedCores: 2, sectionMm2: 2.5, izA: 20 },
    { method: 'Y', material: 'Cu', insulation: 'PVC', loadedCores: 2, sectionMm2: 2.5, izA: 30 },
    { method: 'X', material: 'Cu', insulation: 'PVC', loadedCores: 3, sectionMm2: 6, izA: 40 },
    { method: 'Y', material: 'Cu', insulation: 'PVC', loadedCores: 3, sectionMm2: 6, izA: 40 },
  ],
  temperature: { ambientC: 25, PVC: 1, XLPE: null },
  offRouteCircuits: 1,
  source: 'test',
};

function setup() {
  const ids = createSeededIdGenerator(94);
  let p: Project = createProject({ name: 'D' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
  run(setCableReserves({ boxMm: 0, panelMm: 0 }));
  const place = (code: string, x: number) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: p.floorOrder[0]!,
        catalogCode: code,
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  };
  const panel = (label: string, x: number) => {
    const deviceId = place('GEN-RZV', x);
    const id = ids.next();
    run(createPanel({ id, deviceId, label }));
    return { id, deviceId };
  };
  const breaker = (panelId: Id, label: string, poles: number, ratedCurrentA: number | null) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind: 'breaker', label, poles, ratedCurrentA }));
    return id;
  };
  const toBreaker = (deviceId: Id, panelDeviceId: Id) =>
    run(connectDevice({ deviceId, to: { kind: 'panelDevice', panelDeviceId, channel: 1 } }));
  const chain = (deviceId: Id, to: Id) =>
    run(connectDevice({ deviceId, to: { kind: 'device', deviceId: to } }));
  const rows = (): CableRow[] => cableTable(p, { itemOf, profile }).rows;
  /** Délky v metrech místo skutečných tras, ať jde výsledek spočítat ručně. */
  const sized = (lengths: Record<Id, number | null>, edit = (r: CableRow) => r) => {
    const cables = rows().map((r) => {
      const m = lengths[r.deviceId];
      return edit(m === undefined ? r : { ...r, lengthMm: m === null ? null : m * 1000 });
    });
    const report = cableSizing(p, { itemOf, profile, cables });
    return {
      cables,
      of: (id: Id) => report.rows.find((r) => r.deviceId === id)!,
      findings: () =>
        collectFindings(p, { itemOf, profile, cables }).filter((f) =>
          ['CABLE.VOLTAGE_DROP', 'CABLE.COORDINATION'].includes(f.ruleId),
        ),
    };
  };
  const limit = (value: number) =>
    run(setRuleOverride({ ruleId: 'CABLE.VOLTAGE_DROP', key: 'maxDropPct', value }));
  return {
    get p() {
      return p;
    },
    ids,
    run,
    place,
    panel,
    breaker,
    toBreaker,
    chain,
    sized,
    limit,
  };
}

/** Úsek v dané rovině, bez nakreslené trasy. */
const laid =
  (laying: string, edgeId: Id | null = null) =>
  (r: CableRow): CableRow => ({
    ...r,
    segments: [
      {
        from: { floorId: '' as Id, x: 0, y: 0, zMm: 0 },
        to: { floorId: '' as Id, x: 1, y: 0, zMm: 0 },
        laying,
        source: 'geometry',
        edgeId,
        routeId: null,
        route: null,
      },
    ] as NonNullable<CableRow['segments']>,
  });

describe('vzorce přílohy E proti ručnímu výpočtu', () => {
  const v = { conductivity: 56.0533, sectionMm2: 2.5, lengthM: 20 };
  it('jednofázově a trojfázově, z příkonu i z proudu', () => {
    // 2 · 20 · 3000 / (56,0533 · 2,5 · 230) = 120000 / 32230,65
    expect(voltageDropV({ ...v, phases: 1, voltageV: 230, load: { powerW: 3000 } })).toBeCloseTo(
      3.72316,
      5,
    );
    // 2 · 20 · 16 / (56,0533 · 2,5)
    const load = { currentA: 16, powerFactor: 1 };
    expect(voltageDropV({ ...v, phases: 1, voltageV: 230, load })).toBeCloseTo(4.56708, 5);
    // 25 · 11000 / (56,0533 · 6 · 400) = 275000 / 134527,92
    const three = { conductivity: 56.0533, sectionMm2: 6, phases: 3 as const, voltageV: 400 };
    expect(voltageDropV({ ...three, lengthM: 25, load: { powerW: 11000 } })).toBeCloseTo(
      2.04419,
      5,
    );
    // √3 · 9 · 25 / (56,0533 · 6)
    expect(
      voltageDropV({ ...three, lengthM: 9, load: { currentA: 25, powerFactor: 1 } }),
    ).toBeCloseTo(1.15875, 5);
  });

  it('příkon a jemu odpovídající proud dají stejný úbytek', () => {
    const cos = 0.9;
    for (const [phases, voltageV, k] of [
      [1, 230, 1],
      [3, 400, Math.sqrt(3)],
    ] as const) {
      const currentA = 5000 / (k * voltageV * cos);
      expect(
        voltageDropV({ ...v, phases, voltageV, load: { currentA, powerFactor: cos } }),
      ).toBeCloseTo(voltageDropV({ ...v, phases, voltageV, load: { powerW: 5000 } }), 9);
    }
  });
});

it('materiál a izolace z označení, neznámé označení se neodhaduje', () => {
  expect(cableMake('CYKY-J 3×2,5')).toEqual({ material: 'Cu', insulation: 'PVC' });
  expect(cableMake('H05VV-F 3G1,5')).toEqual({ material: 'Cu', insulation: 'PVC' });
  expect(cableMake('1-AYKY-J 4×16')).toEqual({ material: 'Al', insulation: 'PVC' });
  expect(cableMake('1-CXKH-R-J 3×2,5')).toEqual({ material: 'Cu', insulation: 'XLPE' });
  expect(cableMake('H07RN-F 3G2,5')).toBeNull();
  expect(cableMake(null)).toBeNull();
});

describe('úbytek po úsecích', () => {
  /** RH/FA1 (16 A) → A (20 m) → B (10 m), obě zásuvky 3 kW, CYKY-J 3×2,5. */
  function chainOf2() {
    const s = setup();
    const rh = s.panel('RH', 0);
    const fa = s.breaker(rh.id, 'FA1', 1, 32);
    const a = s.place('GEN-ZAS-1', 5000);
    const b = s.place('GEN-ZAS-1', 9000);
    s.toBreaker(a, fa);
    s.chain(b, a);
    return { ...s, s, rh, fa, a, b, lengths: { [a]: 20, [b]: 10 } };
  }

  it('prvním úsekem teče příkon obou prvků, druhým jen druhého', () => {
    const t = chainOf2();
    t.limit(5);
    const r = t.sized(t.lengths);
    // 2·20·6000/(56,0533·2,5·230) = 7,44633 V; 2·10·3000/(…) = 1,86158 V
    expect(r.of(t.a).drop.segmentV).toBeCloseTo(7.44633, 4);
    expect(r.of(t.b).drop.segmentV).toBeCloseTo(1.86158, 4);
    expect(r.of(t.b).drop.totalPct).toBeCloseTo((9.30791 / 230) * 100, 4);
    expect(r.of(t.b).drop).toMatchObject({ status: 'ok', feederPct: 0, maxPct: 5, missing: [] });
    // 3,24 % a 4,05 %: s mezí 3,5 překročí jen konec obvodu a nález je jeden
    t.limit(3.5);
    const over = t.sized(t.lengths);
    expect([over.of(t.a).drop.status, over.of(t.b).drop.status]).toEqual(['ok', 'over']);
    expect(over.findings().filter((f) => f.code === 'voltageDropOver')).toEqual([
      {
        ruleId: 'CABLE.VOLTAGE_DROP',
        severity: 'warning',
        code: 'voltageDropOver',
        params: { label: over.of(t.b).id, pct: '4,05', max: '3,5' },
        entity: { kind: 'device', id: t.b },
      },
    ]);
  });

  it('bez meze, délky, průřezu nebo příkonu nelze posoudit', () => {
    const t = chainOf2();
    const noLimit = {
      ...profile,
      rules: profile.rules.map((r) =>
        r.id === 'CABLE.VOLTAGE_DROP' ? { ...r, params: { maxDropPct: null } } : r,
      ),
    };
    const cables = t.sized(t.lengths).cables;
    expect(cableSizing(t.p, { itemOf, profile: noLimit, cables }).rows[0]!.drop).toMatchObject({
      status: 'unknown',
      missing: ['limit'],
    });
    const noLength = t.sized({ ...t.lengths, [t.a]: null });
    // chybějící úsek blízko rozvaděče platí i pro prvky za ním
    expect(noLength.of(t.a).drop).toMatchObject({ missing: ['length'], upstream: [] });
    // u kabelu, který údaje má, se ukáže, u kterého chybí
    expect(noLength.of(t.b).drop).toMatchObject({
      status: 'unknown',
      totalPct: null,
      missing: ['upstream'],
      upstream: [noLength.of(t.a).id],
    });
    expect(noLength.findings()).toContainEqual(
      expect.objectContaining({
        ruleId: 'CABLE.VOLTAGE_DROP',
        code: 'sizingUnknown',
        params: { count: 2, total: 2 },
      }),
    );
    t.run(setCableType({ deviceId: t.b, kind: 'power', cableType: 'neznámý' }));
    expect(t.sized(t.lengths).of(t.b).drop.missing).toEqual(['section', 'material']);
    t.run(updateDevice({ id: t.b, catalogCode: 'GEN-ZAS-2' }));
    expect(t.sized(t.lengths).of(t.a).drop.missing).toEqual(['load']);
  });

  it('osvětlení má výchozí mez 3 %, ostatní 5 %, vlastní mez má přednost', () => {
    const t = chainOf2();
    const light = t.place('GEN-SV-STROP', 12000);
    const la = t.breaker(t.rh.id, 'FA2', 1, 10);
    t.toBreaker(light, la);
    const max = () => {
      const r = t.sized(t.lengths);
      return [r.of(t.a).drop.maxPct, r.of(light).drop.maxPct];
    };
    expect(max()).toEqual([5, 3]);
    t.limit(4);
    expect(max()).toEqual([4, 3]);
    // zásuvka, za kterou visí svítidlo, má přísnější mez
    t.chain(light, t.b);
    expect(max()).toEqual([3, 3]);
  });

  it('neznámý příkon jde na přání nahradit proudem jističe, bez proudu ne', () => {
    const t = chainOf2();
    t.limit(5);
    t.run(updateDevice({ id: t.b, catalogCode: 'GEN-ZAS-2' }));
    t.run(updatePanelDevice({ id: t.fa, ratedCurrentA: 16 }));
    t.run(setCableSizing({ unknownLoad: 'breaker' }));
    const r = t.sized(t.lengths).of(t.a);
    expect(r).toMatchObject({ basis: 'breaker', powerW: null, ibA: 16 });
    expect(r.drop.segmentV).toBeCloseTo(4.56708, 5);
    t.run(updatePanelDevice({ id: t.fa, ratedCurrentA: null }));
    expect(t.sized(t.lengths).of(t.a).drop.missing).toEqual(['rating']);
  });

  it('přívod podružného rozvaděče se přičte proudem svého jističe', () => {
    const s = setup();
    s.limit(5);
    const rh = s.panel('RH', 0);
    const rp = s.panel('RP', 9000);
    const feed = s.breaker(rh.id, 'FA1', 3, 25);
    const fa = s.breaker(rp.id, 'FA1', 1, 16);
    const a = s.place('GEN-ZAS-1', 12000);
    s.toBreaker(a, fa);
    const lengths = { [rp.deviceId]: 9, [a]: 20 };
    // dva rozvaděče bez přívodu: není jasné, odkud počítat
    expect(s.sized(lengths).of(a).drop).toMatchObject({ status: 'unknown', missing: ['feed'] });
    s.run(setPanelFeed({ panelId: rp.id, feedDeviceId: feed }));
    s.run(setCableType({ deviceId: rp.deviceId, kind: 'power', cableType: 'CYKY-J 5×6' }));
    const r = s.sized(lengths);
    expect(r.of(rp.deviceId)).toMatchObject({ kind: 'feeder', phases: 3, voltageV: 400, ibA: 25 });
    expect(r.of(rp.deviceId).drop.segmentPct).toBeCloseTo(0.28969, 5);
    expect(r.of(a).drop.feederPct).toBeCloseTo(0.28969, 5);
    expect(r.of(a).drop.totalPct).toBeCloseTo(0.28969 + 1.61877, 4);
  });

  it('trojfázový spotřebič na 400 V, jednofázový na trojfázovém obvodu nelze posoudit', () => {
    const s = setup();
    s.limit(5);
    const rh = s.panel('RH', 0);
    const fa = s.breaker(rh.id, 'FA1', 3, 20);
    const a = s.place('GEN-ZAS400-16', 5000);
    s.toBreaker(a, fa);
    s.run(setCableType({ deviceId: a, kind: 'power', cableType: 'CYKY-J 5×6' }));
    expect(s.sized({ [a]: 25 }).of(a).drop.segmentPct).toBeCloseTo(0.51105, 5);
    const b = s.place('GEN-ZAS-1', 9000);
    s.chain(b, a);
    const r = s.sized({ [a]: 25, [b]: 5 });
    expect(r.of(a).drop.missing).toEqual(['phaseSplit']);
    // třížilový kabel za ním je jednofázový
    expect(r.of(b)).toMatchObject({ phases: 1, voltageV: 230 });
  });
});

describe('koordinace Ib ≤ In ≤ Iz', () => {
  function one(ratedA = 16) {
    const s = setup();
    const rh = s.panel('RH', 0);
    const fa = s.breaker(rh.id, 'FA1', 1, ratedA);
    const a = s.place('GEN-ZAS-1', 5000);
    s.toBreaker(a, fa);
    return { ...s, a, fa, lengths: { [a]: 20 } };
  }

  it('bez podkladů nelze posoudit a řekne proč', () => {
    const t = one();
    t.run(setCableSizing({ temperature: { ambientC: null, PVC: null, XLPE: null }, methods: {} }));
    const r = t.sized(t.lengths, laid('floorConduit')).of(t.a);
    expect(r.load.status).toBe('unknown');
    expect(r.load.missing).toEqual(['powerFactor', 'temperature', 'method', 'grouping']);
  });

  it('navrhne větší průřez až s úplnými podklady a nezmění kabel', () => {
    const t = one();
    t.limit(10);
    t.run(
      setCableSizing({
        ...TABLES,
        ampacity: [
          {
            method: 'X',
            material: 'Cu',
            insulation: 'PVC',
            loadedCores: 2,
            sectionMm2: 2.5,
            izA: 14,
          },
          {
            method: 'X',
            material: 'Cu',
            insulation: 'PVC',
            loadedCores: 2,
            sectionMm2: 4,
            izA: 21,
          },
        ],
      }),
    );
    const row = t.sized(t.lengths, laid('floorConduit')).of(t.a);
    expect(row.candidate).toMatchObject({ sectionMm2: 4, izA: 21 });
    expect(row.sectionMm2).toBe(2.5);
    t.run(setCableSizing({ offRouteCircuits: null }));
    expect(t.sized(t.lengths, laid('floorConduit')).of(t.a).candidate).toBeUndefined();
  });
  it('uložení, teplota a seskupení zmenší Iz z tabulky', () => {
    const t = one();
    t.run(setCableSizing(TABLES));
    const free = t.sized(t.lengths, laid('floorConduit')).of(t.a);
    expect(free.ibA).toBeCloseTo(3000 / 230, 9);
    expect(free.load).toMatchObject({ status: 'ok', izA: 20, method: 'X', circuits: 1 });
    expect(t.sized(t.lengths, laid('wallChase')).of(t.a).load.izA).toBe(30);
    t.run(
      setCableSizing({
        temperature: { ambientC: 40, PVC: 0.9, XLPE: null },
        offRouteCircuits: 3,
        grouping: [
          { circuits: 2, factor: 0.8 },
          { circuits: 4, factor: 0.7 },
        ],
      }),
    );
    // 20 · 0,9 · 0,7: pro tři obvody platí nejbližší vyšší řádek
    const r = t.sized(t.lengths, laid('floorConduit'));
    expect(r.of(t.a).load.izA).toBeCloseTo(12.6, 9);
    expect(r.of(t.a).load).toMatchObject({ status: 'over', groupingFactor: 0.7, tableA: 20 });
    expect(r.findings()).toContainEqual(
      expect.objectContaining({
        code: 'cableOverIz',
        severity: 'error',
        params: { label: r.of(t.a).id, type: 'CYKY-J 3×2,5', a: '16', iz: '12,6' },
      }),
    );
    // víc obvodů, než tabulka zná
    t.run(setCableSizing({ offRouteCircuits: 9 }));
    expect(t.sized(t.lengths, laid('floorConduit')).of(t.a).load.missing).toEqual([
      'groupingFactor',
    ]);
  });

  it('výchozí tabulky: B2 a C pro 2,5 mm², teplota a svazek', () => {
    const t = one();
    t.run(setCableSizing({ powerFactor: 1, offRouteCircuits: 1 }));
    expect(t.sized(t.lengths, laid('floorConduit')).of(t.a).load).toMatchObject({
      status: 'ok',
      method: 'B2',
      izA: 23,
    });
    expect(t.sized(t.lengths, laid('wallChase')).of(t.a).load).toMatchObject({
      method: 'C',
      izA: 27,
    });
    // 37 °C → řádek 40 °C; 10 obvodů → řádek 12: 27 · 0,87 · 0,45
    t.run(
      setCableSizing({
        temperature: { ambientC: 37, PVC: null, XLPE: null },
        offRouteCircuits: 10,
      }),
    );
    const r = t.sized(t.lengths, laid('wallChase')).of(t.a).load;
    expect(r.izA).toBeCloseTo(10.5705, 6);
    expect(r.status).toBe('over');
  });

  it('souběh se počítá z kabelů na společné trase', () => {
    const t = one();
    const fa2 = t.breaker(Object.values(t.p.panels)[0]!.id, 'FA2', 1, 16);
    const b = t.place('GEN-ZAS-1', 6000);
    t.toBreaker(b, fa2);
    t.run(setCableSizing({ ...TABLES, grouping: [{ circuits: 2, factor: 0.5 }] }));
    const r = t.sized({ ...t.lengths, [b]: 5 }, laid('floorConduit', 'e' as Id));
    expect(r.of(t.a).load).toMatchObject({ circuits: 2, izA: 10, status: 'over' });
  });

  it('proud zátěže nad jističem je přetížení', () => {
    const t = one(10);
    t.run(setCableSizing(TABLES));
    const r = t.sized(t.lengths, laid('floorConduit'));
    expect(r.of(t.a).load.status).toBe('over');
    expect(r.findings().map((f) => f.code)).toContain('overloaded');
  });

  it('skutečná trasa dá uložení ze svých úseků', () => {
    const t = one();
    t.run(
      addRoutePath({
        floorId: t.p.floorOrder[0]!,
        laying: 'floorConduit',
        zMm: 0,
        points: [
          { x: 0, y: 0 },
          { x: 5000, y: 0 },
        ],
      }),
    );
    t.run(setCableSizing(TABLES));
    const r = t.sized({}).of(t.a);
    expect(r.lengthM).toBeGreaterThan(5);
    // svislice k prvku volně v místnosti nemá známé uložení
    expect(r.load).toMatchObject({ status: 'unknown', izA: 20, method: 'X' });
    expect(r.load.missing).toContain('laying');
  });
});

it('LED pásek: zatížitelnost ze spotřeby, úbytek podle meze pro pásky', () => {
  const s = setup();
  const rh = s.panel('RH', 0);
  const strip = DEFAULT_CATALOG_CZ.items.find(
    (i) => i.led?.role === 'strip' && i.led.voltageV === 24 && i.led.channels === 1,
  )!;
  const ak = s.ids.next();
  s.run(
    addPanelDevice({
      id: ak,
      panelId: rh.id,
      kind: 'knxActuator',
      label: 'AK1',
      channelType: 'ledCv',
      channels: 4,
    }),
  );
  const a = s.place(strip.code, 5000);
  s.toBreaker(a, ak);
  s.run(updateDevice({ id: a, led: { wattsPerM: 24, lengthM: 5 } }));
  s.run(setCableType({ deviceId: a, kind: 'power', cableType: 'CYKY-O 2×2,5' }));
  s.run(setCableSizing(TABLES));
  s.run(setLedMaxDrop({ pct: 3 }));
  const r = s.sized({ [a]: 10 }, laid('floorConduit')).of(a);
  expect(r).toMatchObject({ kind: 'led', ibA: 5, voltageV: 24, powerW: 120 });
  expect(r.load).toMatchObject({ status: 'ok', izA: 20 });
  // 2 · 10 · 5 / (56 · 2,5) = 0,71429 V z 24 V
  expect(r.drop.totalPct).toBeCloseTo(2.97619, 5);
  expect(r.drop.status).toBe('ok');
});

it('podklady mění jen uživatel a neplatná hodnota neprojde', () => {
  const s = setup();
  expect(() =>
    execute(s.p, setCableSizing({ powerFactor: 1 }), { ids: s.ids, actor: 'automation' }),
  ).toThrow();
  expect(() => s.run(setCableSizing({ powerFactor: 1.5 }))).toThrow();
  s.run(setCableSizing({ powerFactor: 0.9 }));
  s.run(setCableSizing({ offRouteCircuits: 2 }));
  // ukládá se jen změna, návrat k výchozí hodnotě ji zruší
  expect(s.p.cableSizing).toEqual({ powerFactor: 0.9, offRouteCircuits: 2 });
  s.run(setCableSizing({ grouping: [{ circuits: 2, factor: 0.5 }] }));
  expect(cableSizingSettings(s.p).source).toBeNull();
  s.run(
    setCableSizing({
      grouping: DEFAULT_CABLE_SIZING.grouping,
      powerFactor: null,
      offRouteCircuits: null,
    }),
  );
  expect(s.p.cableSizing).toBeUndefined();
  expect(cableSizingSettings(s.p)).toEqual(DEFAULT_CABLE_SIZING);
});
