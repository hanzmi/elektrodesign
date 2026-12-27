import { expect, it } from 'vitest';
import { cableSizingSchema } from './cable-sizing';
import { DEFAULT_CABLE_SIZING, temperatureFactor } from './cable-sizing-defaults';

const { ampacity } = DEFAULT_CABLE_SIZING;
const iz = (method: string, material: string, insulation: string, cores: number, mm2: number) =>
  ampacity.find(
    (r) =>
      r.method === method &&
      r.material === material &&
      r.insulation === insulation &&
      r.loadedCores === cores &&
      r.sectionMm2 === mm2,
  )?.izA;

it('výchozí podklady projdou schématem a každý řádek je jen jednou', () => {
  expect(cableSizingSchema.parse(DEFAULT_CABLE_SIZING)).toEqual(DEFAULT_CABLE_SIZING);
  const keys = ampacity.map((r) =>
    [r.method, r.material, r.insulation, r.loadedCores, r.sectionMm2].join(),
  );
  expect(new Set(keys).size).toBe(keys.length);
  for (const m of Object.values(DEFAULT_CABLE_SIZING.methods))
    expect(iz(m, 'Cu', 'PVC', 2, 2.5)).toBeGreaterThan(0);
});

it('opis tabulek: proud roste s průřezem, klesá s počtem žil, XLPE snese víc než PVC', () => {
  for (const r of ampacity) {
    const { method: m, material, insulation, loadedCores: n, sectionMm2: s } = r;
    const next = ampacity
      .filter((x) => x.sectionMm2 > s && iz(m, material, insulation, n, x.sectionMm2) === x.izA)
      .filter((x) => x.method === m && x.material === material && x.insulation === insulation)
      .filter((x) => x.loadedCores === n);
    for (const x of next) expect(x.izA).toBeGreaterThan(r.izA);
    if (n === 3) expect(iz(m, material, insulation, 2, s)).toBeGreaterThan(r.izA);
    if (insulation === 'PVC') expect(iz(m, material, 'XLPE', n, s)).toBeGreaterThan(r.izA);
  }
});

it('teplota mezi řádky platí podle vyšší, nad tabulkou není', () => {
  expect([30, 31, 40].map((c) => temperatureFactor(c, 'PVC'))).toEqual([1, 0.94, 0.87]);
  expect(temperatureFactor(70, 'PVC')).toBeNull();
  expect(temperatureFactor(70, 'XLPE')).toBe(0.58);
  expect(temperatureFactor(85, 'XLPE')).toBeNull();
});
