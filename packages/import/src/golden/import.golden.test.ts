import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractPdfPage } from '../pdf/extract';
import { detectScale } from '../pdf/scale';
import { ALLPLAN_PROJEKCE_A } from '../profile/defaults';
import { type ImportProfile, groupStyles, pickProfile } from '../profile/styles';
import { proposeImport } from '../propose/import';
import { suggestCrop } from '../propose/walls';
import { hasDum01, readDum01 } from './dum01';

const expected = JSON.parse(
  readFileSync(
    new URL('../../../../fixtures/dum-01-expected/floorplan.expected.json', import.meta.url),
    'utf8',
  ),
) as {
  openings: { byCode: Record<string, { kind: string; count: number }> };
  blinds: { byCode: Record<string, number> };
};

/**
 * Známá odchylka: okno o.03 (s žaluzií r.03) v pravém dolním rohu sousedí se zesíleným
 * zdivem (~690 mm), takže tam stěna ani mezera nevznikne. Import to hlásí varováním
 * o počtu; uživatel otvor doplní v kontrole návrhu (M1c).
 */
const KNOWN_MISSING: Record<string, number> = { 'o.03': 1, 'r.03': 1 };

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
    expect(performance.now() - t0).toBeLessThan(3000);

    const count = (code: string) =>
      result.openings.filter((o) => o.code === code || o.blindCode === code).length;
    for (const [code, e] of Object.entries(expected.openings.byCode)) {
      expect(count(code), code).toBe(e.count - (KNOWN_MISSING[code] ?? 0));
      const kinds = new Set(result.openings.filter((o) => o.code === code).map((o) => o.kind));
      expect([...kinds], code).toEqual([e.kind]);
    }
    for (const [code, n] of Object.entries(expected.blinds.byCode)) {
      expect(count(code), code).toBe(n - (KNOWN_MISSING[code] ?? 0));
    }
    // jediná varování jsou ta o známé odchylce
    expect(result.warnings).toEqual([
      { kind: 'codeCount', code: 'o.03', expected: 4, found: 3 },
      { kind: 'codeCount', code: 'r.03', expected: 4, found: 3 },
    ]);
    // dveře s obloukem mají směr otevírání
    const swung = result.openings.filter((o) => o.kind === 'door' && o.swing);
    expect(swung.length).toBeGreaterThanOrEqual(10);
  });

  it('A4: uložený profil (JSON) se nabídne sám a dá stejný výsledek', async () => {
    const saved = JSON.parse(JSON.stringify(ALLPLAN_PROJEKCE_A)) as ImportProfile;
    const { page, result } = await run(saved);
    expect(pickProfile([saved], groupStyles(page), page.generator)).toEqual(saved);
    const again = await run(saved);
    expect(again.result).toEqual(result);
  });
});
