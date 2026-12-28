import { describe, expect, it } from 'vitest';
import { flux, readPhotometricFile } from './photometric-file';

const bytes = (s: string) => new TextEncoder().encode(s);
const range = (n: number, step: number) => Array.from({ length: n }, (_, i) => i * step);
const gamma = range(37, 5);
/** Lambertův zářič 1000 lm: I0 = 1000 / π. */
const lambert = gamma.map((g) => (g < 90 ? (1000 / Math.PI) * Math.cos((g * Math.PI) / 180) : 0));

function ies(c: number[], rows: number[][], head = '1 -1 1', size = '0.1 1.2 0', type = 1): string {
  return [
    'IESNA:LM-63-2002',
    '[MANUFAC] Zkušební výrobce',
    '[LUMINAIRE] Vzorek',
    'TILT=NONE',
    `${head} ${gamma.length} ${c.length} ${type} 2 ${size}`,
    '1 1 12.5',
    gamma.join(' '),
    c.join(' '),
    ...rows.map((r) => r.map((v) => v.toFixed(4)).join('\n')),
  ].join('\r\n');
}
function ldt(symmetry: number, mc: number, rows: number[][], lor = 100, lumens = 1000): string {
  return [
    'Výrobce',
    1,
    symmetry,
    mc,
    360 / mc,
    gamma.length,
    5,
    'Zpráva',
    'Vzorek LDT',
    '1',
    'a.ldt',
    'dnes',
    1200,
    100,
    50,
    1100,
    80,
    0,
    0,
    0,
    0,
    100,
    lor,
    1,
    0,
    1,
    1,
    'LED',
    lumens,
    4000,
    80,
    20,
    ...Array.from({ length: 10 }, () => 0.5),
    ...range(mc, 360 / mc),
    ...gamma,
    ...rows.flat(),
  ].join('\r\n');
}

describe('fotometrické soubory', () => {
  it('IES rotačně souměrný: tok z křivky, rozměry a údaje', () => {
    const f = readPhotometricFile(bytes(ies([0], [lambert])));
    expect(f).toMatchObject({
      format: 'ies',
      name: 'Vzorek',
      manufacturer: 'Zkušební výrobce',
      watts: 12.5,
      cAngles: [0],
      luminous: { lengthMm: 1200, widthMm: 100 },
    });
    // hrubý krok 5° dělá chybu do 0,5 %
    expect(f.lumens).toBeGreaterThan(995);
    expect(f.lumens).toBeLessThan(1005);
    expect(flux(f.cAngles, f.gammaAngles, f.candelas)).toBeCloseTo(1000, 1);
  });

  it('IES: násobitel, stopy, kruhová plocha a čtvrtinová souměrnost', () => {
    const rows = [1, 2, 3].map((k) => lambert.map((v) => v * k));
    const f = readPhotometricFile(
      bytes(ies([0, 45, 90], rows, '1 1000 2', '-1 -1 0').replace(' 1 2 -1', ' 1 1 -1')),
    );
    expect(f.cAngles).toEqual([0, 45, 90, 135, 180, 225, 270, 315]);
    expect(f.candelas[1]).toEqual(f.candelas[3]);
    // rovina 0° v IES leží podél svítidla, tedy v C90
    expect(f.candelas[0]![0]! / f.candelas[2]![0]!).toBeCloseTo(3, 3);
    expect(f.lumens).toBeGreaterThan(3900);
    // kruh o průměru 1 stopy má stejnou plochu jako náhradní čtverec
    expect(f.luminous!.lengthMm * f.luminous!.widthMm).toBeCloseTo((Math.PI * 304.8 ** 2) / 4, 0);
  });

  it.each([
    [1, 1, 24, 1],
    [2, 13, 24, 24],
    [3, 13, 24, 24],
    [4, 7, 24, 24],
    [0, 24, 24, 24],
  ])('LDT souměrnost %i doplní celý kruh', (symmetry, count, mc, planes) => {
    const f = readPhotometricFile(
      bytes(
        ldt(
          symmetry,
          mc,
          Array.from({ length: count }, () => lambert),
        ),
      ),
    );
    expect(f).toMatchObject({ format: 'ldt', name: 'Vzorek LDT', lumens: 1000, watts: 20 });
    expect(f.cAngles).toHaveLength(planes);
    expect(flux(f.cAngles, f.gammaAngles, f.candelas)).toBeCloseTo(1000, 1);
  });

  it('LDT souměrnost C90–C270 začíná rovinou C270', () => {
    const rows = Array.from({ length: 13 }, (_, i) => lambert.map((v) => v * (i + 1)));
    const f = readPhotometricFile(bytes(ldt(3, 24, rows)));
    const at = (c: number) => f.candelas[f.cAngles.indexOf(c)]![0]!;
    expect(at(0) / at(270)).toBeCloseTo(7, 3);
    expect(at(90) / at(270)).toBeCloseTo(13, 3);
    expect(at(180)).toBe(at(0));
  });

  it('LDT: účinnost sníží tok svítidla, rozložení zůstane na 1000 lm', () => {
    const f = readPhotometricFile(bytes(ldt(1, 24, [lambert.map((v) => v * 0.8)], 80, 2000)));
    expect(f.lumens).toBeCloseTo(1600, 0);
    expect(flux(f.cAngles, f.gammaAngles, f.candelas)).toBeCloseTo(1000, 1);
  });

  it.each([
    ['nesmysl', 'Soubor není IES ani EULUMDAT'],
    [ies([0], [lambert], '1 -1 1', '0 0 0', 2), 'typu C'],
    [ies([0], [lambert]).slice(0, 400), 'předčasně'],
    [ies([0], [lambert.map(() => 0)]), 'nulovou'],
    [ies([0, 30], [lambert, lambert]), 'celý kruh'],
    [ies([0], [lambert]).replace('TILT=NONE', 'TILT=A.TLT'), 'náklonu'],
  ])('vadný soubor odmítne se srozumitelným důvodem (%#)', (text, reason) => {
    expect(() => readPhotometricFile(bytes(text))).toThrow(reason);
  });
});
