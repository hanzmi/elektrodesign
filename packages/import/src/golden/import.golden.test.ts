import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractPdfPage } from '../pdf/extract';
import { checkScaleByDimensions } from '../pdf/dimensions';
import { detectScale, mmPerPtForScale } from '../pdf/scale';
import { ALLPLAN_PROJEKCE_A } from '../profile/defaults';
import { type ImportProfile, groupStyles, pickProfile } from '../profile/styles';
import { profileFromSuggestion, suggestStyles } from '../profile/suggest';
import { proposeImport } from '../propose/import';
import { suggestCrop } from '../propose/walls';
import { hasDum01, readDum01 } from './dum01';

/** Násobek časových limitů (pod měřením pokrytí je kód pomalejší, viz vitest.config.ts). */
const PERF = Number(process.env['ED_PERF_SCALE'] ?? '1');

const expected = JSON.parse(
  readFileSync(
    new URL('../../../../fixtures/dum-01-expected/floorplan.expected.json', import.meta.url),
    'utf8',
  ),
) as {
  rooms: {
    items: {
      number: string;
      name: string;
      type: string;
      clearHeightMm: number;
      areaM2: number;
    }[];
  };
  tolerances: { roomAreaPct: number };
  openings: { byCode: Record<string, { kind: string; count: number }> };
  blinds: { byCode: Record<string, number> };
};

async function run(profile: ImportProfile) {
  const page = await extractPdfPage(readDum01());
  const scale = detectScale(page.texts)!;
  const crop = suggestCrop(page, profile)!;
  return { page, result: proposeImport(page, profile, { mmPerPt: scale.mmPerPt, crop }) };
}

describe.skipIf(!hasDum01)('golden: import půdorysu dum-01', () => {
  it('A2: počty otvorů a žaluzií podle výpisu prvků', async () => {
    const t0 = performance.now();
    const { result } = await run(ALLPLAN_PROJEKCE_A);
    expect(performance.now() - t0).toBeLessThan(3000 * PERF);

    const count = (code: string) =>
      result.openings.filter((o) => o.code === code || o.blindCode === code).length;
    for (const [code, e] of Object.entries(expected.openings.byCode)) {
      expect(count(code), code).toBe(e.count);
      const kinds = new Set(result.openings.filter((o) => o.code === code).map((o) => o.kind));
      expect([...kinds], code).toEqual([e.kind]);
    }
    for (const [code, n] of Object.entries(expected.blinds.byCode)) {
      expect(count(code), code).toBe(n);
    }
    // roh se zesíleným zdivem (o.03 u rohu) se uzavře sám, varování nejsou (M1c)
    expect(result.warnings).toEqual([]);
    expect(result.walls.unclosedCorners).toEqual([]);
    // okno u zesíleného rohu má šířku jako ostatní o.03
    const o03 = result.openings.filter((o) => o.code === 'o.03').map((o) => o.widthMm);
    expect(Math.max(...o03) - Math.min(...o03)).toBeLessThanOrEqual(60);
    // dveře s obloukem mají směr otevírání
    const swung = result.openings.filter((o) => o.kind === 'door' && o.swing);
    expect(swung.length).toBeGreaterThanOrEqual(10);
  });

  it('A1: 12 místností s číslem, názvem, druhem, výškou a plochou ±3 % proti tabulce', async () => {
    const { result } = await run(ALLPLAN_PROJEKCE_A);
    const numbered = result.rooms.filter((r) => r.number !== '');
    expect(
      numbered.map((r) => ({
        number: r.number,
        name: r.name,
        type: r.type,
        clearHeightMm: r.clearHeightMm,
        areaM2: r.areaTableM2,
      })),
    ).toEqual(expected.rooms.items);
    for (const r of numbered) {
      const e = expected.rooms.items.find((x) => x.number === r.number)!;
      expect(Math.abs(r.areaM2 - e.areaM2) / e.areaM2, r.number).toBeLessThanOrEqual(
        expected.tolerances.roomAreaPct / 100,
      );
    }
  });

  it('A9: kóty sedí na 1 : 50; při chybném 1 : 100 se navrhne 1 : 50', async () => {
    const page = await extractPdfPage(readDum01());
    const crop = suggestCrop(page, ALLPLAN_PROJEKCE_A)!;
    const ok = checkScaleByDimensions(page, ALLPLAN_PROJEKCE_A, {
      mmPerPt: mmPerPtForScale(50),
      crop,
    });
    expect(ok.matched).toBeGreaterThanOrEqual(20);
    expect(ok.ratio).toBeCloseTo(1, 2);
    expect(ok.suggestedDenominator).toBeNull();
    const wrong = checkScaleByDimensions(page, ALLPLAN_PROJEKCE_A, {
      mmPerPt: mmPerPtForScale(100),
      crop,
    });
    expect(wrong.suggestedDenominator).toBe(50);
  });

  it('A4: uložený profil (JSON) se nabídne sám a dá stejný výsledek', async () => {
    const saved = JSON.parse(JSON.stringify(ALLPLAN_PROJEKCE_A)) as ImportProfile;
    const { page, result } = await run(saved);
    expect(pickProfile([saved], groupStyles(page), page.generator)).toEqual(saved);
    const again = await run(saved);
    expect(again.result).toEqual(result);
  });

  it('neznámý výkres: návrh stylů a tlouštěk bez profilu dá stejné stěny a otvory', async () => {
    const page = await extractPdfPage(readDum01());
    const scale = detectScale(page.texts)!;
    const t0 = performance.now();
    const s = suggestStyles(page, { mmPerPt: scale.mmPerPt });
    expect(performance.now() - t0).toBeLessThan(3000 * PERF);
    expect(s.wallKey).toBe('1.42|#000000|-|-|');
    expect(s.openingKey).toBe('0.51|#000000|-|-|');
    // tloušťky z výkresu: skladby z výpisu (125, 200, 250, 440) a garáž 300
    for (const t of [125, 200, 250, 300, 440]) expect(s.wallThicknessesMm, String(t)).toContain(t);

    const blank: ImportProfile = { id: 'x', name: 'x', styleRules: [], wallThicknessesMm: [] };
    const { result } = await run(profileFromSuggestion(blank, s));
    const { result: reference } = await run(ALLPLAN_PROJEKCE_A);
    expect(result.walls.walls.length).toBe(reference.walls.walls.length);
    expect(result.openings.map((o) => o.code).sort()).toEqual(
      reference.openings.map((o) => o.code).sort(),
    );
  });
});
