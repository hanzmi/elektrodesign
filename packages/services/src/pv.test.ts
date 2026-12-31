import {
  type EnergySettings,
  type Project,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { describe, expect, it } from 'vitest';
import { setEnergy } from './energy';
import { energyYear } from './energy-year';
import { pvWiring } from './pv-strings';

const ids = createSeededIdGenerator(1);
const project = (energy: EnergySettings): Project =>
  execute(createProject({ name: 'Dům' }, ids), setEnergy({ energy }), { ids, actor: 'user' }).state;

/** Smyšlený panel s kulatými čísly pro ruční výpočet. */
const panel = {
  name: 'Zkušební',
  wp: 400,
  widthMm: 1000,
  heightMm: 2000,
  vocV: 50,
  vmpV: 40,
  iscA: 11,
  impA: 10,
  vocPct: -0.2,
  pmaxPct: -0.4,
  iscPct: 0,
};
const field = { id: 'j', name: 'Jih', kwp: 4, tiltDeg: 35, azimuthDeg: 0, lossPct: 0 };
const tracker = { id: 'a', name: 'MPPT A', minV: 200, maxV: 800, maxA: 12, maxIscA: 15 };
const wired: EnergySettings = {
  panel,
  pv: [field],
  inverter: { acKw: 4, maxDcV: 1000, trackers: [tracker] },
  strings: [{ id: 's', name: 'String 1', fieldId: 'j', trackerId: 'a', count: 10, parallel: 1 }],
  cellMinC: -25,
  cellMaxC: 75,
};

describe('stringy', () => {
  it('ruční výpočet napětí v mrazu a v horku', () => {
    const { strings, trackers } = pvWiring(project(wired));
    const [s] = strings;
    // −25 °C: 50 V × (1 + 0,2 % × 50) = 55 V; pracovní 40 V × 1,2 = 48 V
    expect(s!.vocMaxV).toBeCloseTo(550, 9);
    expect(s!.vmpMaxV).toBeCloseTo(480, 9);
    // 75 °C: 40 V × 0,8 = 32 V
    expect(s!.vmpMinV).toBeCloseTo(320, 9);
    // 200 / 32 = 6,25 → 7; nejmenší z 1000 / 55 = 18,2 a 800 / 48 = 16,7 → 16
    expect(s!.allowed).toEqual({ min: 7, max: 16 });
    expect(s!.issues).toEqual([]);
    expect(trackers[0]).toMatchObject({ strings: 1, impA: 10, iscA: 11, issues: [] });
  });

  it('pracovní napětí započítá růst proudu s teplotou', () => {
    const { strings } = pvWiring(project({ ...wired, panel: { ...panel, iscPct: 0.05 } }));
    // výkon 0,8, proud 1,025
    expect(strings[0]!.vmpMinV).toBeCloseTo((400 * 0.8) / 1.025, 9);
    expect(
      pvWiring(project({ ...wired, panel: { ...panel, iscPct: 0.05 } })).trackers[0]!.impA,
    ).toBeCloseTo(10.25, 9);
  });

  it('překročené meze', () => {
    const at = (count: number, extra: Partial<EnergySettings> = {}) =>
      pvWiring(project({ ...wired, strings: [{ ...wired.strings![0]!, count }], ...extra }))
        .strings[0]!.issues;
    expect(at(6)).toEqual(['belowMppt']);
    expect(at(17)).toEqual(['aboveMppt']);
    expect(at(19)).toEqual(['overMaxDc', 'aboveMppt']);
    expect(at(10, { panel: { ...panel, maxSystemV: 500 } })).toEqual(['overPanelSystem']);
  });

  it('souběh na jednom vstupu: proud a různé stringy', () => {
    const [first] = wired.strings!;
    const two = pvWiring(
      project({ ...wired, strings: [first!, { ...first!, id: 't', count: 9 }] }),
    );
    expect(two.trackers[0]).toMatchObject({ strings: 2, impA: 20, iscA: 22 });
    expect(two.trackers[0]!.issues).toEqual(['overCurrent', 'overIsc', 'mixed']);
    expect(
      pvWiring(project({ ...wired, strings: [{ ...first!, parallel: 2 }] })).trackers[0]!.issues,
    ).toEqual(['overCurrent', 'overIsc']);
  });

  it('chybějící podklady nic netvrdí', () => {
    const { strings } = pvWiring(
      project({
        strings: [{ ...wired.strings![0]!, fieldId: null, trackerId: null }],
      }),
    );
    expect(strings[0]).toMatchObject({ vocMaxV: null, allowed: null });
    expect(strings[0]!.issues).toEqual(['noField', 'noTracker', 'missingTemperature']);
    const noLimits = pvWiring(
      project({
        ...wired,
        panel: { ...panel, vocPct: undefined },
        inverter: { ...wired.inverter!, maxDcV: undefined },
      }),
    ).strings[0]!;
    expect(noLimits.issues).toEqual(['missingPanel', 'missingInverter']);
    expect(noLimits.allowed).toBeNull();
  });
});

describe('rok', () => {
  const house = {
    kind: 'profile' as const,
    id: 'dum',
    name: 'Dům',
    backup: true,
    hourlyKw: new Array<number>(24).fill(1),
  };
  const set: EnergySettings = {
    latitude: 50,
    pv: [field],
    inverter: { acKw: 100 },
    loads: [house],
    year: {
      pvKwh: new Array<number>(12).fill(310),
      buyKc: new Array<number>(24).fill(6),
      sellKc: 1,
      investKc: 100_000,
      yearlyKc: 500,
    },
  };

  it('měsíce dají zadanou výrobu a bilance sedí', () => {
    const r = energyYear(project(set))!;
    expect(r.issues).toEqual([]);
    for (const m of r.months) {
      expect(m.pvKwh).toBeCloseTo(310, 6);
      expect(m.pvKwh + m.importKwh).toBeCloseTo(m.loadKwh + m.exportKwh, 6);
    }
    expect(r.total.loadKwh).toBeCloseTo(8760, 6);
    expect(r.total.importWithoutKwh).toBeCloseTo(8760, 6);
    // úspora = nekoupená energie po 6 Kč + přetok po 1 Kč − roční náklady
    const used = r.total.pvKwh - r.total.exportKwh;
    expect(r.savingKc).toBeCloseTo(used * 6 + r.total.exportKwh - 500, 4);
    expect(r.paybackYears).toBeCloseTo(100_000 / r.savingKc!, 9);
    expect(r.selfUsePct).toBeCloseTo((100 * used) / 3720, 6);
  });

  it('baterie zvýší vlastní spotřebu a den končí tam, kde začal', () => {
    const plain = energyYear(project(set))!;
    const stored = energyYear(
      project({
        ...set,
        battery: { usableKwh: 5, chargeKw: 5, dischargeKw: 5, roundTripPct: 100, reservePct: 20 },
      }),
    )!;
    expect(stored.selfUsePct!).toBeGreaterThan(plain.selfUsePct!);
    for (const m of stored.months)
      expect(m.pvKwh + m.importKwh).toBeCloseTo(m.loadKwh + m.exportKwh, 1);
  });

  it('hodinová cena, sezónní spotřeba a oříznutí střídačem', () => {
    const night = { ...set, pv: [field], year: { ...set.year!, sellKc: 0, yearlyKc: 0 } };
    // drahý proud jen v noci: panely v tu dobu nevyrábí a neušetří nic
    const buyKc = new Array<number>(24).fill(0).map((_, h) => (h < 3 ? 10 : 0));
    expect(energyYear(project({ ...night, year: { ...night.year, buyKc } }))!.savingKc).toBeCloseTo(
      0,
      9,
    );
    const loadPct = [200, ...new Array<number>(11).fill(100)];
    const winter = energyYear(project({ ...set, year: { ...set.year!, loadPct } }))!;
    expect(winter.months[0]!.loadKwh).toBeCloseTo(31 * 48, 6);
    const small = energyYear(project({ ...set, inverter: { acKw: 0.5 } }))!;
    expect(small.total.clippedKwh).toBeGreaterThan(0);
    expect(small.total.pvKwh + small.total.clippedKwh).toBeCloseTo(3720, 4);
  });

  it('bez podkladů úsporu netvrdí', () => {
    expect(energyYear(project({ latitude: 50 }))).toBeNull();
    const r = energyYear(project({ ...set, year: { investKc: 1000 } }))!;
    expect(r.issues).toEqual(['noYield', 'noPrices']);
    expect(r.savingKc).toBeNull();
    expect(r.paybackYears).toBeNull();
    const noPv = energyYear(project({ ...set, pv: [] }))!;
    expect(noPv.issues).toEqual(['noShape']);
    expect(noPv.savingKc).toBeNull();
  });
});
