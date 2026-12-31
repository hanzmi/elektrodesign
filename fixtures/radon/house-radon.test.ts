import { describe, expect, it } from 'vitest';
import {
  type Command,
  type Id,
  type Project,
  createSeededIdGenerator,
  execute,
  removeRadonField,
  addRadonDivider,
  saveRadon,
  saveRadonField,
  saveRadonLink,
  setFoundation,
  updateFloor,
} from '../../packages/core/src/index';
import {
  addPipeParts,
  addRoutePath,
  markPipeEnd,
  pipeAssemblies,
  pipeBill,
  pipeClashes,
  radonBranch,
  radonReport,
  removePipePart,
  savePipePassage,
  savePipeRun,
  saveRadonRecord,
  setPipePart,
} from '../../packages/geometry/src/index';
import { loadEdc, saveEdc } from '../../packages/io/src/index';
import { assemblyParts, pipePartLines } from '../../packages/electrical/src/index';
import { buildHouseRadon, radonRun } from './house-radon';

const base = buildHouseRadon();
const ids = createSeededIdGenerator(77);
const apply = (p: Project, ...list: Command[]) =>
  list.reduce((q, c) => execute(q, c, { ids, actor: 'user' }).state, p);
const codes = (p: Project) => radonReport(p).issues.map((x) => x.code);
const part = (p: Project, mark: string) =>
  pipeAssemblies(p)
    .flatMap((a) => a.parts)
    .find((x) => x.mark === mark)!;
const productId = (p: Project, name: string) =>
  p.pipework!.products.find((x) => x.name === name)!.id;
const cut = apply(base, savePipeRun({ id: radonRun(base, 'Druhé pole'), startTarget: null }));

describe('odvětrání podloží na domě A se středním pasem', () => {
  it('pas rozdělí štěrk na dvě pole, obě mají cestu k vyústění a délky se počítají jednou', () => {
    const r = radonReport(base);
    // vnitřek mezi tvárnicemi 125 mm od osy a středním pasem 400 mm
    expect(r.regions.map((x) => x.areaM2)).toEqual([35.0625, 33.1875]);
    expect([r.connected, r.total]).toEqual([2, 2]);
    expect(r.lengths).toEqual({ drainMm: 10_000, solidMm: 10_000 });
    const [one, two] = r.collectors.map((c) => c.path!.map((s) => s.partId));
    expect(one!.length).toBe(6);
    expect(two!.slice(1)).toEqual(one!.slice(2));
    expect(r.outlets).toMatchObject([{ mark: 'R1.6', aboveRoofMm: null }]);
    expect(pipeClashes(base).map((x) => [x.mark, x.kind])).toEqual([
      ['R1.2', 'strip'],
      ['R1.4', 'slab'],
      ['R1.5', 'slab'],
    ]);
  });

  it('odpojení druhého pole ukáže jen jeho větev', () => {
    const r = radonReport(cut);
    expect([r.connected, r.total]).toEqual([1, 2]);
    expect(r.fields.map((x) => x.state)).toEqual(['connected', 'blocked']);
    const drain = part(cut, 'R2.1').part.id;
    expect(r.issues.filter((x) => x.code === 'fieldBlocked')).toMatchObject([
      { name: 'Pole 2', partId: drain },
    ]);
    expect(radonBranch(cut, drain)).toEqual({
      ...{ parts: [drain], fields: [cut.radon!.fields[1]!.id], out: false },
    });
    expect(radonBranch(base, drain).parts).toHaveLength(5);
    expect(r.lengths).toEqual(radonReport(base).lengths);
  });

  it('propojení s důvodem pole odvětrá přes sousední, výjimka ho z počtu vyřadí', () => {
    const [a, b] = cut.radon!.fields.map((x) => x.id) as [Id, Id];
    const linked = apply(cut, saveRadonLink({ a, b, reason: 'Otvory v pasu podle projektu' }));
    expect(radonReport(linked).fields[1]!.state).toBe('linked');
    expect(radonReport(linked).connected).toBe(2);
    const exempt = apply(cut, saveRadonField({ id: b, exempt: 'Pod nevytápěnou částí' }));
    expect(radonReport(exempt)).toMatchObject({ connected: 1, total: 1 });
    expect(() => apply(cut, saveRadonLink({ a, b: a, reason: 'x' }))).toThrow('dvě různá pole');
  });

  it('nepotvrzená část, předěl a poloha mimo vrstvu se hlásí', () => {
    const [, b] = base.radon!.fields.map((x) => x.id) as [Id, Id];
    expect(codes(apply(base, removeRadonField({ id: b })))).toContain('region');
    const split = apply(
      base,
      addRadonDivider({ a: { x: 0, y: 6000 }, b: { x: 5000, y: 6000 }, reason: 'Zateplený pruh' }),
    );
    expect(radonReport(split).regions).toHaveLength(3);
    expect(codes(split)).toContain('region');
    // trubka ve stejném půdorysu, ale pod vrstvou, pole neobsluhuje
    const run = base.pipework!.runs[0]!;
    const deep = apply(base, savePipeRun({ id: run.id, start: { ...run.start, zMm: -500 } }));
    expect(radonReport(deep).fields[0]!.state).toBe('empty');
    expect(codes(deep)).toContain('offLayer');
    const none = apply(base, saveRadon({ layer: null }));
    expect(radonReport(none)).toMatchObject({ connected: 0, regions: [] });
    expect(codes(none)).toContain('layer');
  });

  it('kanalizace vedle odvětrání se s ním nespojí a výkaz nezmění', () => {
    const { floorId } = base.pipework!.runs[0]!;
    const drain = part(base, 'R2.1').part.id;
    const q = apply(
      cut,
      addRoutePath({
        ...{ floorId, laying: 'floorConduit', zMm: -250 },
        points: [
          { x: 7450, y: 1100 },
          { x: 7450, y: 3000 },
        ],
        pipe: { discipline: 'waste', medium: null, diameterMm: 100 },
      }),
      savePipeRun({ name: 'Svod', floorId, start: base.pipework!.runs[1]!.start }),
    );
    expect(radonReport(q)).toMatchObject({ connected: 1, total: 2 });
    expect(pipeClashes(q).some((x) => x.partId === drain && x.kind === 'route')).toBe(true);
    expect(pipeBill(q).rows).toEqual(pipeBill(cut).rows);
  });

  it('vložené podlaží posune vazbu stoupačky a zbývající výšku', () => {
    expect(radonReport(base).levels.map((x) => [x.name, x.zMm, x.mark])).toEqual([
      ['Přízemí', 0, 'R1.5'],
      ['Podkroví', 3000, 'R1.5'],
    ]);
    const top = base.floorOrder[1]!;
    const outlet = part(base, 'R1.6').part.id;
    const aimed = apply(
      base,
      removePipePart({ id: outlet, rest: 'all' }),
      markPipeEnd({
        ...{ partId: part(base, 'R1.5').part.id, end: 1, state: 'outlet' },
        target: { kind: 'place', floorId: top, x: 7600, y: 1000, zMm: 3760 },
      }),
    );
    expect(pipeAssemblies(aimed)[0]!.issues).toEqual([]);
    expect(radonReport(aimed).connected).toBe(2);
    const higher = apply(aimed, updateFloor({ id: top, elevationMm: 5800 }));
    expect(pipeAssemblies(higher)[0]!.issues).toMatchObject([
      { code: 'target', gap: { alongMm: 2800, sideMm: expect.closeTo(0) as number, upMm: 0 } },
    ]);
    expect(radonReport(higher).levels[1]).toMatchObject({ zMm: 5800 });
  });

  it('ventilátor objedná jen aktivní odtah a otočený nebo bez napájení se ohlásí', () => {
    const riser = part(base, 'R1.5').part.id;
    const outlet = part(base, 'R1.6').part.id;
    const fanId = productId(base, 'Ventilátor');
    const runId = radonRun(base, 'Hlavní větev');
    const withFan = (own: number) =>
      apply(
        base,
        removePipePart({ id: outlet, rest: 'all' }),
        addPipeParts({
          ...{ runId, on: { partId: riser, end: 1 } },
          parts: [{ productId: fanId, own }, { productId: productId(base, 'Vyústění') }],
        }),
      );
    const passive = withFan(0);
    expect(codes(passive)).toContain('fanExtra');
    expect(pipeBill(passive).skipped).toMatchObject([{ mark: 'R1.6', why: 'mode' }]);
    expect(pipePartLines(passive).some((x) => JSON.stringify(x).includes('Ventilátor'))).toBe(
      false,
    );
    const sewage = pipeBill(passive).rows.filter((x) => x.product.uses.includes('sewage'));
    const active = apply(passive, saveRadon({ mode: 'active' }));
    expect(codes(active)).toEqual(expect.arrayContaining(['fanData', 'fanPower', 'fanService']));
    expect(codes(active)).not.toContain('fanDirection');
    expect(pipePartLines(active).some((x) => JSON.stringify(x).includes('Ventilátor'))).toBe(true);
    expect(pipeBill(active).rows.filter((x) => x.product.uses.includes('sewage'))).toEqual(sewage);
    const prepared = apply(base, saveRadon({ mode: 'prepared' }));
    expect(codes(prepared)).toContain('fanReserve');
    expect(codes(apply(prepared, saveRadon({ fan: { partId: riser } })))).not.toContain(
      'fanReserve',
    );
    expect(codes(apply(base, saveRadon({ mode: 'active' })))).toContain('fanMissing');
  });

  it('prostup chce řešení, utěsnění i návaznost na izolaci', () => {
    const gaps = (p: Project) => radonReport(p).passages.map((x) => [x.marks, x.gaps]);
    expect(gaps(base)).toEqual([
      [['R1.2'], ['solution', 'seal']],
      [
        ['R1.4', 'R1.5'],
        ['solution', 'seal', 'barrier'],
      ],
    ]);
    const where = { partId: part(base, 'R1.5').part.id, kind: 'slab' as const, stripId: null };
    const half = apply(base, savePipePassage({ ...where, solution: 'Objímka' }));
    expect(gaps(half)[1]![1]).toEqual(['seal', 'barrier']);
    const full = apply(
      half,
      savePipePassage({ ...where, solution: 'Objímka', seal: 'Manžeta', barrier: 'Detail D4' }),
    );
    expect(gaps(full)[1]![1]).toEqual([]);
    expect(radonReport(full).proof.effect).toBe('unverified');
  });

  it('nízké místo trasy chce řešení kondenzátu', () => {
    expect(codes(base)).not.toContain('lowPoint');
    const run = base.pipework!.runs[0]!;
    const falling = apply(
      base,
      savePipeRun({ id: run.id, start: { ...run.start, zMm: -200, risePct: -1 } }),
    );
    expect(radonReport(falling).lowPoints.map((x) => x.mark)).toEqual(['R1.3']);
    expect(codes(falling)).toContain('lowPoint');
    expect(
      codes(apply(falling, saveRadon({ condensate: 'Odvodnění podle projektu' }))),
    ).not.toContain('lowPoint');
  });

  it('změna provedení označí dotčené doklady a účinnost nepotvrdí', () => {
    const riser = part(base, 'R1.5').part.id;
    const p = apply(
      base,
      saveRadonRecord({ kind: 'inspection', partId: riser, date: '2026-06-01', person: 'A' }),
      saveRadonRecord({
        ...{ kind: 'measurement', date: '2026-09-01', person: 'B', value: 120, unit: 'Bq/m³' },
      }),
    );
    expect(radonReport(p).proof).toMatchObject({ inspection: true, effect: 'measured' });
    const moved = apply(p, setPipePart({ id: riser, trimMm: 200 }));
    expect(radonReport(moved).records.map((x) => x.state)).toEqual(['changed', 'changed']);
    expect(radonReport(moved).proof).toMatchObject({ inspection: false, effect: 'recheck' });
    const again = apply(moved, saveRadonRecord({ id: p.radon!.records[0]!.id, reviewed: true }));
    expect(radonReport(again).records[0]!.state).toBe('valid');
    expect(() =>
      apply(base, saveRadonRecord({ kind: 'measurement', date: '2026-09-01', value: 1 })),
    ).toThrow('jednotku');
  });

  it('odstup posoudí jen proti zadané hodnotě a bez střechy ho nehádá', () => {
    const required = apply(
      base,
      saveRadon({
        distances: [{ kind: 'aboveRoof', minMm: 500, source: 'P', edition: '', scope: '' }],
      }),
    );
    expect(radonReport(required).distances).toMatchObject([{ actualMm: null, ok: null }]);
    expect(codes(required)).toContain('distanceUnknown');
    expect(radonReport(base).distances).toEqual([]);
  });

  it('montážní list má pole, prostupy a doklady a v řezu úrovně podlaží', () => {
    const tr = (k: string, v?: Record<string, unknown>) => `${k} ${JSON.stringify(v ?? {})}`;
    const parts = assemblyParts(cut, { groups: ['pipes'], stage: null }, tr);
    const sheet = parts.find((x) => x.id === 'radon')!;
    expect(sheet.drawing).not.toBeNull();
    expect(sheet.tables[0]!.title).toContain('"n":1,"of":2');
    expect(sheet.tables[0]!.rows.map((r) => [r[0], r[1]])).toEqual([
      ['Pole 1', '35,06'],
      ['Pole 2', '33,19'],
    ]);
    expect(sheet.tables[2]!.rows).toHaveLength(4);
    expect(sheet.open.join()).toContain('radon.issue.fieldBlocked');
  });

  it('projekt se uloží a načte beze změny; bez základů se nic nepokazí', () => {
    expect(loadEdc(saveEdc(base, { assets: {} })).project).toEqual(base);
    const bare = apply(base, setFoundation({ layers: [] }));
    expect(radonReport(bare).fields.map((x) => x.state)).toEqual(['lost', 'lost']);
  });
});
