import type { Id } from '@ed/core';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildImportPlan } from '../propose/plan';
import { proposeRasterImport } from '../raster/openings';
import { readPngGray } from './png';

/** Násobek časových limitů (pod měřením pokrytí je kód pomalejší, viz vitest.config.ts). */
const PERF = Number(process.env['ED_PERF_SCALE'] ?? '1');

const fixture = (rel: string) =>
  fileURLToPath(new URL(`../../../../fixtures/${rel}`, import.meta.url));
/** Soukromý obrázek (docs/plan/M6.md Q3): jen lokálně, v repozitáři není. */
const BUNGALOV = fixture('rastr-local/BUNGALOV_97.png');
const HERO = fixture('rastr/hero-floorplan.png');

function analyze(path: string, mmPerPx: number) {
  const img = readPngGray(path);
  const t0 = performance.now();
  const r = proposeRasterImport(img, { mmPerPx });
  return { ...r, ...r.raster, ms: performance.now() - t0 };
}

/** Zpracuje se až v prvním testu (přeskočená sada bez obrázku tak nic nečte). */
function lazy(path: string, mmPerPx: number) {
  let r: ReturnType<typeof analyze> | undefined;
  return () => (r ??= analyze(path, mmPerPx));
}

/** Vnější rozměry: obálka os + tloušťka stěny na obvodu. */
function outer(r: ReturnType<typeof analyze>) {
  const xs = r.walls.nodes.map((n) => n.x);
  const ys = r.walls.nodes.map((n) => n.y);
  const t = Math.max(...r.walls.walls.map((w) => w.thicknessMm));
  return {
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
    t,
  };
}

describe.skipIf(!existsSync(BUNGALOV))('golden B1: BUNGALOV_97 (rastr, lokálně)', () => {
  // měřítko čarou po kótě 15,3 m: vynášecí čáry na x 100,5 a 1 118 px
  const mmPerPx = 15300 / 1017.5;
  const get = lazy(BUNGALOV, mmPerPx);

  it('obvod 15,3 × 7,8 m ± 1 %, stěny bez vyřazených a otevřených rohů', () => {
    const r = get();
    expect(r.thicknessesMm).toContain(375);
    const o = outer(r);
    // obvodová stěna 375 mm (25 px); osy obvodu + tloušťka = vnější rozměr
    expect(Math.abs(o.w + 375 - 15300) / 15300).toBeLessThan(0.01);
    expect(Math.abs(o.h + 375 - 7800) / 7800).toBeLessThan(0.01);
    expect(r.walls.rejected).toEqual([]);
    expect(r.walls.unclosedCorners).toEqual([]);
  });

  it('všech 10 místností s plochou ±5 % proti textu v plánu', () => {
    const r = get();
    const expected = [2.3, 3.2, 3.7, 5.8, 9.2, 9.3, 10.0, 10.1, 14.6, 29.9];
    const got = r.rooms.map((x) => x.areaM2).sort((a, b) => a - b);
    expect(got).toHaveLength(10);
    got.forEach((a, i) => {
      const e = expected[i]!;
      // 3,2 m²: instalační blok 480 mm u horní stěny se bere jako mezera → +7 % (viz M6.md §9)
      const tol = e === 3.2 ? 0.07 : 0.05;
      expect(Math.abs(a - e) / e, `${e} m²: ${a}`).toBeLessThan(tol);
    });
  });

  it('okna v obvodových stěnách, dveře s obloukem a směrem otevírání', () => {
    const r = get();
    const count = (kind: string, swing: boolean) =>
      r.openings.filter((o) => o.kind === kind && (o.swing !== null) === swing).length;
    // 10 dveří s obloukem (i vstupní) a 10 oken
    expect(count('door', true)).toBeGreaterThanOrEqual(9);
    expect(count('window', false)).toBeGreaterThanOrEqual(10);
    expect(r.openings.every((o) => o.code === null)).toBe(true);
    // žádný otvor nepřesahuje konec své stěny (jinak by ho plán vynechal)
    const { skipped } = buildImportPlan(r, {
      floorId: 'F' as Id,
      originMm: { x: 0, y: 0 },
      reason: () => '',
    });
    expect(skipped).toEqual([]);
  });

  it('B6: zpracování pod 1 s', () => {
    const r = get();
    expect(r.ms).toBeLessThan(1000 * PERF);
  });
});

describe('golden B2: hero-floorplan (rastr)', () => {
  const get = lazy(HERO, 15);

  it('stěny obou křídel a chodby, místnosti mezi nimi', () => {
    const r = get();
    expect(r.thicknessesMm).toEqual([120]);
    // obálka os v px: vnější stěny 81..1086 × 197..758
    const xs = r.walls.nodes.map((n) => n.x / 15);
    const ys = r.walls.nodes.map((n) => n.y / 15);
    expect(Math.min(...xs)).toBeCloseTo(81, -1);
    expect(Math.max(...xs)).toBeCloseTo(1086, -1);
    expect(Math.min(...ys)).toBeCloseTo(197, -1);
    expect(Math.max(...ys)).toBeCloseTo(758, -1);
    expect(r.walls.walls.length).toBeGreaterThanOrEqual(25);
    expect(r.walls.rejected).toEqual([]);
    expect(r.rooms.length).toBeGreaterThanOrEqual(6);
    // vstupy (oranžové čárkované oblouky) i čárkované oblouky vnitřních dveří
    expect(r.openings.filter((o) => o.kind === 'door' && o.swing).length).toBeGreaterThanOrEqual(4);
    expect(r.ms).toBeLessThan(1000 * PERF);
  });
});
