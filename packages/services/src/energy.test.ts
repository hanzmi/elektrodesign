import type { EnergyDay, EnergySettings } from '@ed/core';
import { createProject, createSeededIdGenerator, execute } from '@ed/core';
import { describe, expect, it } from 'vitest';
import {
  type EnergyDayResult,
  clearSky,
  dayOfYear,
  declination,
  energyReport,
  setEnergy,
  simulateDay,
} from './energy';

const flat = (kw: number) => new Array<number>(24).fill(kw);
const at = (hours: Record<number, number>) => flat(0).map((_, h) => hours[h] ?? 0);
const day: EnergyDay = { id: 'd', name: 'Den', month: 6, day: 21, skyPct: 100 };
const house = { kind: 'profile' as const, id: 'dum', name: 'Dům', backup: true };
const battery = {
  usableKwh: 10,
  chargeKw: 5,
  dischargeKw: 5,
  roundTripPct: 81,
  reservePct: 20,
};
/** Výroba + síť + úbytek baterie = spotřeba + přetok + nevyužito + ztráty. */
const balanced = (r: EnergyDayResult) =>
  expect(r.pvKwh + r.importKwh + r.socStartKwh - r.socEndKwh).toBeCloseTo(
    r.loadKwh + r.exportKwh + r.curtailedKwh + r.lossKwh,
    9,
  );

describe('Slunce', () => {
  it('deklinace, výška v poledne a orientace', () => {
    expect(dayOfYear(1, 1)).toBe(1);
    expect(dayOfYear(12, 31)).toBe(365);
    expect(declination(dayOfYear(6, 21))).toBeCloseTo(23.45, 1);
    expect(declination(dayOfYear(12, 21))).toBeCloseTo(-23.45, 1);
    const noon = (tiltDeg: number, azimuthDeg = 0, hour = 12) =>
      clearSky(50, 172, hour, { tiltDeg, azimuthDeg });
    // vodorovně platí Haurwitz: zenit 50 − 23,45°
    const cosZ = Math.cos(((50 - declination(172)) * Math.PI) / 180);
    expect(noon(0)).toBeCloseTo(1098 * cosZ * Math.exp(-0.057 / cosZ), 6);
    expect(clearSky(50, 172, 0.5, { tiltDeg: 0, azimuthDeg: 0 })).toBe(0);
    // západní plocha odpoledne dostane stejně jako východní dopoledne
    expect(noon(35, 90, 16)).toBeCloseTo(noon(35, -90, 8), 6);
    expect(noon(35, 90, 16)).toBeGreaterThan(noon(35, -90, 16));
  });

  it('zimní jižní plocha vyrobí méně než letní', () => {
    const set: EnergySettings = {
      latitude: 50,
      pv: [{ id: 'j', name: 'Jih', kwp: 10, tiltDeg: 35, azimuthDeg: 0, lossPct: 14 }],
      inverter: { acKw: 10 },
    };
    const summer = simulateDay(set, day).pvKwh;
    const winter = simulateDay(set, { ...day, month: 12 }).pvKwh;
    expect(summer).toBeGreaterThan(winter * 1.5);
    // nízké Slunce v zimě: jasný den má jen kolem osmi hodin světla
    expect(simulateDay(set, { ...day, skyPct: 50 }).pvKwh).toBeCloseTo(summer / 2, 6);
  });
});

describe('bilance dne', () => {
  it('ruční výpočet: přebytek nabije baterii, zbytek odteče, večer vybíjí', () => {
    const set: EnergySettings = {
      inverter: { acKw: 10 },
      battery,
      loads: [{ ...house, hourlyKw: at({ 12: 1, 20: 8 }) }],
    };
    // tři hodiny po 5 kW, v poledne 1 kW spotřeby
    const r = simulateDay(set, { ...day, pvKw: at({ 11: 5, 12: 5, 13: 5 }) });
    // do baterie se vejde 10 / 0,9 = 11,11 kWh ze 14 kWh přebytku
    expect(r.socEndKwh).toBeCloseTo(10 - 5 / 0.9, 6);
    expect(r.exportKwh).toBeCloseTo(14 - 10 / 0.9, 6);
    // večer 8 kW: baterie dá nejvýš 5 kW, síť 3 kW
    expect(r.importKwh).toBeCloseTo(3, 6);
    expect(r.peakImportKw).toBeCloseTo(3, 6);
    expect(r.loadKwh).toBeCloseTo(9, 9);
    expect(r.selfSufficiencyPct).toBeCloseTo(100 * (6 / 9), 6);
    balanced(r);
  });

  it('běžný provoz nechá zásobu pro výpadek a střídač ořízne výrobu', () => {
    const set: EnergySettings = {
      inverter: { acKw: 3 },
      battery,
      exportKw: 1,
      loads: [{ ...house, hourlyKw: at({ 2: 5, 3: 5, 4: 5 }) }],
    };
    const r = simulateDay(set, { ...day, startSocPct: 100, pvKw: at({ 12: 9 }) });
    expect(Math.min(...r.steps.map((s) => s.socKwh))).toBeCloseTo(2, 9);
    expect(Math.max(...r.steps.map((s) => s.pvKw))).toBe(3);
    balanced(r);
    const full = simulateDay(
      { ...set, loads: [] },
      { ...day, startSocPct: 100, pvKw: at({ 12: 9 }) },
    );
    // plná baterie: 1 kW do sítě, 2 kW se nevyužijí
    expect([full.exportKwh, full.curtailedKwh]).toEqual([1, 2]);
    balanced(full);
  });

  it('wallbox bere přebytek a zbytek dobije do odjezdu pod limitem jističe', () => {
    const set: EnergySettings = {
      inverter: { acKw: 10 },
      importKw: 9,
      loads: [
        { ...house, hourlyKw: flat(1) },
        {
          kind: 'ev',
          id: 'auto',
          name: 'Auto',
          backup: false,
          kwh: 30,
          minKw: 4,
          maxKw: 11,
          from: 10,
          to: 20,
          control: 'surplus',
        },
      ],
    };
    const r = simulateDay(set, { ...day, pvKw: at({ 11: 7, 12: 7, 13: 4 }) });
    const auto = r.loads.find((l) => l.id === 'auto')!;
    const evAt = (h: number) => r.steps.find((s) => s.hour === h)!.loadKw - 1;
    // přebytek 6 kW; ve 13 h jen 3 kW, to je pod nejmenším výkonem
    expect([evAt(10), evAt(11), evAt(12), evAt(13)]).toEqual([0, 6, 6, 0]);
    // zbylých 18 kWh při 9 − 1 kW začne ve 17:45 a skončí přesně v odjezd
    expect([evAt(17.5), evAt(17.75), evAt(19.75)]).toEqual([0, 8, 8]);
    expect(r.peakImportKw).toBeCloseTo(9, 9);
    expect([auto.kwh, auto.missingKwh]).toEqual([30, 0]);
    expect(r.issues).toEqual([]);
    balanced(r);
    // jistič nechá jen 3,5 kW, pod nejmenším výkonem wallboxu: nabije se jen z přebytku
    const weak = simulateDay(
      { ...set, importKw: 4.5 },
      { ...day, pvKw: at({ 11: 7, 12: 7, 13: 4 }) },
    );
    expect(weak.loads.find((l) => l.id === 'auto')).toMatchObject({ kwh: 12, missingKwh: 18 });
    expect(weak.issues).toEqual(['notDelivered']);
    balanced(weak);
  });

  it('výpadek: jen zálohované okruhy, záložní výkon a vyčerpaná baterie', () => {
    const set: EnergySettings = {
      inverter: { acKw: 10, backupKw: 3 },
      battery: { ...battery, roundTripPct: 100 },
      loads: [
        { ...house, hourlyKw: flat(2) },
        { ...house, id: 'sauna', name: 'Sauna', backup: false, hourlyKw: flat(6) },
      ],
    };
    const outage = { from: 0, to: 4 };
    const r = simulateDay(set, { ...day, startSocPct: 100, pvKw: flat(0), outage });
    // 4 h × 2 kW z 10 kWh, síť nic
    expect(r.steps.filter((s) => s.hour < 4).every((s) => s.gridKw === 0 && s.loadKw === 2)).toBe(
      true,
    );
    expect(r.unservedKwh).toBe(0);
    const long = simulateDay(set, {
      ...day,
      startSocPct: 100,
      pvKw: flat(0),
      outage: { from: 0, to: 8 },
    });
    expect(long.unservedKwh).toBeCloseTo(6, 9);
    expect(long.issues).toEqual(['backupShort']);
    const weak = simulateDay(
      { ...set, inverter: { acKw: 10, backupKw: 1.5 } },
      { ...day, startSocPct: 100, pvKw: flat(5), outage },
    );
    expect(weak.unservedKwh).toBeCloseTo(4 * 0.5, 9);
    for (const x of [r, long, weak]) balanced(x);
  });
});

it('příkaz: neplatné hodnoty, stejné ID a smazání', () => {
  const ids = createSeededIdGenerator(3);
  const p = createProject({ name: 'Dům' }, ids);
  const run = (energy: EnergySettings | null, from = p) =>
    execute(from, setEnergy({ energy }), { ids, actor: 'user' }).state;
  expect(() => run({ latitude: 90 })).toThrow('Zkontrolujte');
  expect(() => run({ days: [day, day] })).toThrow('stejné ID');
  const next = run({ latitude: 50, days: [day] });
  expect(energyReport(next)[0]!.issues).toEqual(['noPv']);
  expect(energyReport(run({ days: [day] }))[0]!.issues).toEqual(['noPv', 'noLatitude']);
  expect(run(null, next).energy).toBeUndefined();
});
