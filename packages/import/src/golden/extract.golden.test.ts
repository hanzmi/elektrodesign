import { describe, expect, it } from 'vitest';
import { extractPdfPage } from '../pdf/extract';
import { detectScale } from '../pdf/scale';
import { ALLPLAN_PROJEKCE_A, DEFAULT_PROFILES } from '../profile/defaults';
import { classifyPage, groupStyles, pickProfile } from '../profile/styles';
import { hasDum01, readDum01 } from './dum01';

/** Počty podle sondy nad d.1_04_pudorys.pdf (docs/plan/M1b.md, sekce 2). */
describe.skipIf(!hasDum01)('golden: extrakce půdorysu dum-01', () => {
  it('list, styly, vrstvy a texty odpovídají sondě', async () => {
    const t0 = performance.now();
    const page = await extractPdfPage(readDum01());
    const ms = performance.now() - t0;

    const near = (w: number) => (p: { style: { widthPt: number } }) =>
      Math.abs(p.style.widthPt - w) < 0.01;
    expect(page.widthPt).toBeCloseTo(2976.38, 1);
    expect(page.heightPt).toBeCloseTo(1683.78, 1);
    expect(page.paths.filter(near(1.42))).toHaveLength(61);
    expect(page.paths.filter((p) => p.style.stroke === null)).toHaveLength(1203);
    const arcs = page.paths
      .filter(near(0.51))
      .flatMap((p) => p.segments)
      .filter((s) => s.kind === 'curve');
    expect(arcs.length).toBeGreaterThanOrEqual(34);
    expect(new Set(page.paths.map((p) => p.style.layer).filter(Boolean)).size).toBe(9);
    expect(page.texts.length).toBeGreaterThanOrEqual(636);
    expect(ms).toBeLessThan(3000);
  });
});

describe.skipIf(!hasDum01)('golden: měřítko dum-01', () => {
  it('z razítka 1 : 50', async () => {
    const page = await extractPdfPage(readDum01());
    expect(detectScale(page.texts)).toMatchObject({ denominator: 50, labelled: true });
  });
});

describe.skipIf(!hasDum01)('golden: třídění stylů dum-01', () => {
  it('výchozí profil Allplan se nabídne sám a najde stěny bez rámečku', async () => {
    const page = await extractPdfPage(readDum01());
    expect(page.generator).toMatch(/^ALLPLAN/);
    const groups = groupStyles(page);
    expect(pickProfile(DEFAULT_PROFILES, groups, page.generator)).toBe(ALLPLAN_PROJEKCE_A);
    const r = classifyPage(page, ALLPLAN_PROJEKCE_A);
    expect(r.frames).toHaveLength(4);
    expect(r.byClass.wall).toHaveLength(43);
  });
});
