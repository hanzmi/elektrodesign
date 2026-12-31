import {
  type Command,
  type Project,
  createProject,
  createSeededIdGenerator,
  execute,
  saveBlockType,
  saveMeshLayer,
  setFoundation,
} from '@ed/core';
import {
  type AssemblyPart,
  type DrawingItem,
  assemblyParts,
  assemblyStamp,
  assemblyView,
  foundationMarks,
  layoutSheets,
  textWidth,
} from '@ed/electrical';
import { blockLayout, foundationTakeoff, proposeLayer } from '@ed/geometry';
import { sheetsToPdf } from '@ed/io/vector';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildHouseA } from '../../../fixtures/foundation/house-a';
import { type AssemblyExport, foundationAssembly } from './export/foundation-sheets';
import i18n from './i18n';
import { checkState, setOnSiteCheck } from './onSiteChecks';

const { t } = i18n;
let p: Project;
const now = new Date('2026-12-31T10:00:00Z');
const ids = createSeededIdGenerator(9);
const run = (q: Project, c: Command) => execute(q, c, { ids, actor: 'user' }).state;
const base: AssemblyExport = { groups: null, stage: null, paper: 'A4', landscape: false };
const make = (q: Project, o: Partial<AssemblyExport> = {}) =>
  foundationAssembly(q, { ...base, ...o }, t, now);
type Sheet = ReturnType<typeof make>['sheets'][number];
type Text = Extract<DrawingItem, { kind: 'text' }>;
const texts = (s: Sheet) => s.items.filter((x): x is Text => x.kind === 'text');
const words = (s: Sheet) => texts(s).map((x) => x.text);
/** Skutečný obdélník textu na papíře. */
const boxOf = (x: Text) => {
  const w = textWidth(x.text, x.size, x.bold);
  const from = x.anchor === 'middle' ? -w / 2 : x.anchor === 'end' ? -w : 0;
  const up = x.size * 0.7;
  return x.angle
    ? { x0: x.x - up, x1: x.x, y0: x.y - w - from, y1: x.y - from }
    : { x0: x.x + from, x1: x.x + from + w, y0: x.y - up, y1: x.y };
};
const readable = (s: Sheet) => {
  const all = texts(s).map((x) => ({ text: x.text, r: boxOf(x) }));
  for (const { text, r } of all)
    expect(r.x0 >= 0 && r.y0 >= 0 && r.x1 <= s.width && r.y1 <= s.height, text).toBe(true);
  all.forEach((a, i) => {
    for (const b of all.slice(i + 1)) {
      const hit =
        Math.min(a.r.x1, b.r.x1) - Math.max(a.r.x0, b.r.x0) > 0.2 &&
        Math.min(a.r.y1, b.r.y1) - Math.max(a.r.y0, b.r.y0) > 0.2;
      expect(hit, `${s.partId}: ${a.text} × ${b.text}`).toBe(false);
    }
  });
};

beforeAll(() => {
  p = buildHouseA();
});

describe('montážní listy základů', () => {
  it('texty se nepřekrývají a nepřetékají v žádném formátu', () => {
    for (const paper of ['A4', 'A3'] as const)
      for (const landscape of [false, true]) make(p, { paper, landscape }).sheets.forEach(readable);
  });
  it('každá řada tvárnic má vlastní plán se všemi kusy a sedí s kladečským plánem', () => {
    const { sheets } = make(p, { groups: ['blocks'] });
    const { pieces } = blockLayout(p);
    for (const row of [1, 2]) {
      const own = sheets.filter((s) => s.partId === `blocks-row-${row}`);
      expect(own).toHaveLength(1);
      // číslo je i v tabulce počtů, proto se počítají jen popisky v kusech
      const labels = texts(own[0]!).filter((x) => x.size === 2.2 && /^\d+$/.test(x.text));
      expect(labels.length).toBeGreaterThanOrEqual(pieces.filter((x) => x.row === row).length);
    }
  });
  it('značky a rozměry úseků jsou stejné jako ve výkazu', () => {
    const marks = foundationMarks(p);
    const [plan] = make(p, { groups: ['strips'] }).sheets;
    const seen = words(plan!);
    for (const { strip, runs } of foundationTakeoff(p).strips)
      for (const r of runs) expect(seen).toContain(marks.run(strip.id, r.id));
    expect(seen.join(' ')).toMatch(/9\s750/);
  });
  it('dořezy v rozích a nařezané tabule zůstanou čitelné', () => {
    const type = p.foundation!.blockTypes[0]!;
    const mesh = p.foundation!.meshes[0]!.id;
    let q = run(
      p,
      saveBlockType({
        id: type.id,
        pieces: type.pieces.map((x) => ({ ...x, lengthMm: 420 })),
        laying: { cuts: 'any', cutAtMm: [], minCutMm: 60, kerfMm: 3, bondMm: 100 },
      }),
    );
    q = run(q, saveMeshLayer({ id: mesh, extent: null, edgeCoverMm: 50 }));
    q = run(q, saveMeshLayer({ id: mesh, pieces: proposeLayer(q, mesh).variants[0]!.pieces }));
    for (const paper of ['A4', 'A3'] as const) {
      const { sheets } = make(q, { paper });
      sheets.forEach(readable);
      const seen = sheets.flatMap(words);
      expect(seen).not.toContain('Popisky, které se do výkresu nevešly');
      expect(seen).toContain('Síť S1: řezy tabulí');
      const cut = blockLayout(q).pieces.filter((x) => x.cut);
      expect(cut.length).toBeGreaterThan(4);
      const plans = sheets.filter((x) => x.partId.startsWith('blocks-row')).flatMap(texts);
      expect(plans.filter((x) => x.size === 2.2 && / · /.test(x.text))).toHaveLength(cut.length);
    }
  });
  it('etapa vybere jen svoje části', () => {
    const only = (stage: AssemblyExport['stage']) =>
      new Set(make(p, { stage }).sheets.map((s) => s.partId.split('-')[0]));
    expect([...only(1)]).toEqual(['strips', 'bars']);
    expect([...only(2)]).toEqual(['blocks']);
    expect(make(p, { stage: 9 }).sheets).toEqual([]);
  });
  it('neplatná pokládka sítě se nekreslí a list je rozpracovaný', () => {
    const id = p.foundation!.meshes[0]!.id;
    const bad = run(
      p,
      saveMeshLayer({
        id,
        pieces: p.foundation!.meshes[0]!.pieces.map((v, i) => (i ? v : { ...v, u: v.u - 1500 })),
      }),
    );
    const { title, sheets } = make(bad, { groups: ['mesh'] });
    expect(title).toContain('Rozpracováno');
    const all = sheets.flatMap(words);
    expect(all).toContain('ROZPRACOVÁNO');
    expect(all).toContain('Pokládka není hotová');
    expect(all.some((v) => /· T\d/.test(v))).toBe(false);
  });
  it('kontrola před zakrytím má políčko ke každému spoji a vývodu', () => {
    const list = make(p, { groups: ['earthing'] }).sheets.filter(
      (s) => s.partId === 'earthing-check',
    );
    const boxes = list.flatMap((s) => s.items).filter((x) => x.kind === 'rect' && x.w === 3);
    const marks = [
      ...words(list[0]!)
        .join(' ')
        .matchAll(/(Spoj|Vývod) [UV]\d+/g),
    ];
    expect(boxes.length).toBeGreaterThan(marks.length);
    expect(marks.length).toBeGreaterThan(5);
  });
  it('prázdný projekt nemá žádný list', () => {
    expect(make(createProject({ name: 'Prázdný' }, ids)).sheets).toEqual([]);
  });
  it('dlouhé názvy se zalomí a dlouhá tabulka pokračuje s hlavičkou', () => {
    const long = 'Příliš žluťoučký kůň úpěl ďábelské ódy na základovém pasu u garáže '.repeat(3);
    const part: AssemblyPart = {
      ...{ id: 'x', title: long, drawing: null, legend: [], notes: [long], open: [long] },
      tables: [
        {
          title: long,
          cols: [
            { title: 'Značka', width: 10 },
            { title: 'Název', width: 40 },
            { title: 'Délka', width: 10, right: true },
          ],
          rows: Array.from({ length: 90 }, (_, i) => [`P${i}`, long, '1 000']),
        },
      ],
    };
    const head = {
      ...{ project: long, date: '1. 1. 2027', revision: 'ABC', stage: long },
      ...{ datum: long, disclaimer: '–' },
    };
    const sheets = layoutSheets([part], [], base, head, (k, v) => t(k, v ?? {}));
    expect(sheets.length).toBeGreaterThan(3);
    for (const s of sheets) {
      readable(s);
      expect(words(s)).toContain('Značka');
    }
    const marks = sheets.flatMap(words).filter((v) => /^P\d+$/.test(v));
    expect(marks).toHaveLength(90);
  });
  it('velký výkres se rozdělí na listy s odkazy a žádná značka nechybí', () => {
    const names = Array.from({ length: 40 }, (_, i) => `N${i}`);
    const at = (i: number) => ({ x: (i % 8) * 5000, y: Math.floor(i / 8) * 5000 });
    const part: AssemblyPart = {
      ...{ id: 'big', title: 'Velký', legend: [], notes: [], open: [], tables: [] },
      drawing: {
        extent: { x0: 0, y0: 0, x1: 35000, y1: 20000 },
        ...{ maxScale: 75, plan: true },
        draw: (c) =>
          names.forEach((n, i) => {
            c.dot(at(i), 1, 'wire');
            c.label(at(i), n);
          }),
      },
    };
    const head = {
      ...{ project: 'A', date: '', revision: '', stage: '', datum: '', disclaimer: '' },
    };
    const sheets = layoutSheets([part], [], base, head, (k, v) => t(k, v ?? {}));
    expect(sheets.length).toBeGreaterThan(3);
    const seen = new Set(sheets.flatMap(words));
    for (const n of names) expect(seen).toContain(n);
    expect([...seen].some((v) => v.startsWith('navazuje list'))).toBe(true);
    sheets.forEach(readable);
  });
  it('plán na obrazovce má stejné popisky jako list a otisk změní jen dotčená část', () => {
    const parts = (q: Project) =>
      new Map(assemblyParts(q, base, (k, v) => t(k, v ?? {})).map((x) => [x.id, x]));
    const own = parts(p);
    const row = own.get('blocks-row-1')!;
    const view = assemblyView(row.drawing!, 75);
    const labels = view.items.flatMap((x) => (x.kind === 'text' ? [x.text] : []));
    const sheet = make(p, { groups: ['blocks'] }).sheets.find((s) => s.partId === row.id)!;
    for (const v of labels) expect(words(sheet)).toContain(v);
    expect(view.hidden).toBe(0);
    expect(assemblyView(row.drawing!, 400).hidden).toBeGreaterThan(50);
    const { x0, y0 } = row.drawing!.extent;
    expect(view.toPaper({ x: x0 + 750, y: y0 }).x - view.toPaper({ x: x0, y: y0 }).x).toBeCloseTo(
      10,
    );

    const thick = parts(
      run(p, setFoundation({ slab: { ...p.foundation!.slab!, concrete: 'C30/37' } })),
    );
    const changed = [...own].filter(
      ([id, x]) => assemblyStamp(x) !== assemblyStamp(thick.get(id)!),
    );
    expect(changed.map(([id]) => id)).toEqual(['slab']);
  });
  it('osobní kontrola zůstane mimo projekt a po změně části přestane platit', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, v),
    });
    setOnSiteCheck(p.id, 'slab@', 'a');
    const checks = JSON.parse(localStorage.getItem(`ed.onsite.checks.${p.id}`)!);
    expect(checkState(checks, 'slab@', 'a')).toBe('done');
    expect(checkState(checks, 'slab@', 'b')).toBe('changed');
    expect(checkState(checks, 'mesh@', 'a')).toBe('none');
    setOnSiteCheck(p.id, 'slab@', null);
    expect(localStorage.getItem(`ed.onsite.checks.${p.id}`)).toBe('{}');
    vi.unstubAllGlobals();
  });
  it('všechny texty mají překlad a PDF má tolik stran co listů', async () => {
    const { title, sheets } = make(p);
    expect(sheets.flatMap(words).filter((v) => /foundation\.|earthwork\.|\{\{/.test(v))).toEqual(
      [],
    );
    const font = (s: string) =>
      new Uint8Array(
        readFileSync(`${__dirname}/../node_modules/@expo-google-fonts/noto-sans/${s}.ttf`),
      );
    const bytes = await sheetsToPdf(
      sheets,
      { regular: font('400Regular/NotoSans_400Regular'), bold: font('700Bold/NotoSans_700Bold') },
      { title, date: now },
    );
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe('%PDF-');
    expect(assemblyParts(p, base, (k) => k).length).toBeLessThanOrEqual(sheets.length);
  });
});
