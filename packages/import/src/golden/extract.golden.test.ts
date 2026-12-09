import { describe, expect, it } from 'vitest';
import { extractPdfPage } from '../pdf/extract';
import { detectScale } from '../pdf/scale';
import { ALLPLAN_PROJEKCE_A, DEFAULT_PROFILES } from '../profile/defaults';
import { classifyPage, groupStyles, pickProfile } from '../profile/styles';
import { proposeWalls, suggestCrop } from '../propose/walls';
import { hasDum01, readDum01 } from './dum01';

/** Násobek časových limitů (pod měřením pokrytí je kód pomalejší, viz vitest.config.ts). */
const PERF = Number(process.env['ED_PERF_SCALE'] ?? '1');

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
    expect(ms).toBeLessThan(3000 * PERF);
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

describe.skipIf(!hasDum01)('golden: stěny dum-01 (A3)', () => {
  it('výřez kolem domu a garáže, obvod domu 19 380 × 9 630 mm ± 20 mm, tloušťky dle profilu', async () => {
    const page = await extractPdfPage(readDum01());
    const scale = detectScale(page.texts)!;
    const crop = suggestCrop(page, ALLPLAN_PROJEKCE_A)!;
    const t0 = performance.now();
    const r = proposeWalls(page, ALLPLAN_PROJEKCE_A, { mmPerPt: scale.mmPerPt, crop });
    expect(performance.now() - t0).toBeLessThan(1000 * PERF);

    // osa obvodové stěny 440 mm je 220 mm od vnějšího líce
    const ext = r.walls.filter((w) => w.thicknessMm === 440);
    const pts = ext.flatMap((w) => [r.nodes[w.start]!, r.nodes[w.end]!]);
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs) + 440).toBeCloseTo(19380, -1.4);
    expect(Math.max(...ys) - Math.min(...ys) + 440).toBeCloseTo(9630, -1.4);

    const thick = new Set(r.walls.map((w) => w.thicknessMm));
    expect([...thick].sort((a, b) => a - b)).toEqual([125, 200, 250, 300, 440]);
    expect(r.walls.every((w) => w.snapped)).toBe(true);
    expect(r.walls.length).toBeGreaterThanOrEqual(30);
  });
});
