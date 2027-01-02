import { readFileSync } from 'node:fs';
import {
  type Command,
  type DrawingNote,
  type Project,
  addFloor,
  applyPatches,
  createProject,
  createSeededIdGenerator,
  execute,
  issueDrawings,
  saveDrawingNote,
  saveDrawingSection,
  setDrawingOptions,
} from '../../packages/core/src';
import { type BuildingSet, buildingSet, sectionThrough } from '../../packages/electrical/src';
import {
  addOpening,
  addWalls,
  openingSchedule,
  removeOpening,
  updateOpening,
} from '../../packages/geometry/src';
import { loadEdc, saveEdc } from '../../packages/io/src';
import { beforeEach, expect, test } from 'vitest';

const ids = createSeededIdGenerator(12);
let p: Project;
const run = (c: Command) => {
  const r = execute(p, c, { ids, actor: 'user' });
  p = r.state;
  return r;
};
const draw = (extra = {}): BuildingSet =>
  buildingSet(p, (k, v) => [k, ...Object.values(v ?? {})].join(' '), { date: '1', ...extra });
const numbers = (s: BuildingSet) => s.sheets.map((x) => x.number);
const prints = (s: BuildingSet) =>
  Object.fromEntries(s.sheets.map((x) => [x.number, x.fingerprint]));
const windows = () => Object.values(p.openings).filter((o) => o.kind === 'window');

beforeEach(() => {
  p = loadEdc(readFileSync('fixtures/twin/house.edc')).project;
});

test('dům se dvěma podlažími a střechou má šest listů, všechny se vejdou', () => {
  const s = draw();
  expect(numbers(s)).toEqual(['A101', 'A102', 'A103', 'A201', 'A301', 'A401']);
  expect(s.sheets.every((x) => x.fits && x.state === 'draft')).toBe(true);
  expect(s.sheets[4]!.views).toHaveLength(4);
  // kontrolní úsečka 10 m: v měřítku 1:100 má na papíře 100 mm
  const facade = s.sheets[4]!;
  expect(facade.views[0]!.scale).toBe(100);
  const bar = facade.items.find((i) => i.kind === 'line' && i.stroke === 'frame');
  const [a, b] = bar?.kind === 'line' ? bar.pts : [];
  expect(b![0] - a![0]).toBeCloseTo(100, 6);
});

test('přízemní dům bez střechy nemá list patra ani střechy', () => {
  p = createProject({ name: 'Malý' }, ids);
  run(addFloor({ name: '1. NP' }));
  run(addFloor({ name: '2. NP' }));
  const points = [
    { x: 0, y: 0 },
    { x: 8000, y: 0 },
    { x: 8000, y: 6000 },
    { x: 0, y: 6000 },
  ];
  run(
    addWalls({
      ...{ floorId: p.floorOrder[0]!, points, closed: true, thicknessMm: 300, type: 'exterior' },
    }),
  );
  expect(numbers(draw())).toEqual(['A101', 'A201', 'A301']);
  const wallId = Object.values(p.walls)[0]!.id;
  run(
    addOpening({
      ...{ wallId, kind: 'window', offsetMm: 2000, widthMm: 1000, heightMm: 1200, sillMm: 900 },
    }),
  );
  expect(numbers(draw())).toEqual(['A101', 'A201', 'A301', 'A401']);
  // celková kóta je přes vnější líce
  const texts = draw().sheets[0]!.items.flatMap((i) => (i.kind === 'text' ? [i.text] : []));
  expect(texts).toEqual(expect.arrayContaining(['8300', '8000', '6300', '6000', '1000']));
  run(setDrawingOptions({ format: 'A4' }));
  expect(draw().sheets[0]).toMatchObject({ width: 297, height: 210, fits: true });
});

test('dvě stejná okna jsou 2 ks jednoho typu, po změně rozměru dva typy', () => {
  const group = () => openingSchedule(p).filter((g) => g.rows[0]!.kind === 'window');
  expect(group().map((g) => g.rows.map((r) => r.mark))).toEqual([['O01', 'O02']]);
  run(updateOpening({ id: windows()[0]!.id, widthMm: 1300 }));
  expect(group().map((g) => [g.name, g.rows.map((r) => r.mark)])).toEqual([
    ['O-A', ['O01']],
    ['O-B', ['O02']],
  ]);
});

test('posun okna změní jeho půdorys, fasádu a řez tímto oknem, ne jiné patro', () => {
  const [o] = windows();
  const line = sectionThrough(p, o!.id)!;
  run(saveDrawingSection({ id: 's', name: 'B', ...line }));
  const before = draw();
  const at = (s: BuildingSet, number: string) =>
    s.sheets.find((x) => x.number === number)!.hits.find((h) => h.id === o!.id)!;
  expect(at(before, 'A201')).toBeDefined();
  const shift = (mm: number) => run(updateOpening({ id: o!.id, offsetMm: o!.offsetMm + mm }));
  const changed = (s: BuildingSet) => numbers(s).filter((n) => prints(s)[n] !== prints(before)[n]);
  const moved = shift(300);
  const after = draw();
  // řez vede oknem pořád, posun podél stěny na něm není vidět
  expect(changed(after)).toEqual(['A101', 'A301']);
  expect(Math.abs(at(after, 'A101').x - at(before, 'A101').x)).toBeCloseTo(300 / 50, 3);
  expect(Math.abs(at(after, 'A301').x - at(before, 'A301').x)).toBeCloseTo(300 / 100, 3);
  p = applyPatches(p, moved.inversePatches);
  expect(prints(draw())).toEqual(prints(before));
  // dál než o půl šířky už řez okno mine
  shift(700);
  expect(changed(draw())).toEqual(['A101', 'A201', 'A301']);
  expect(at(draw(), 'A201')).toBeUndefined();
});

test('vydání zafixuje značky, pozná změněné listy a poznámka bez prvku se ohlásí', () => {
  const [first, second] = windows();
  const note: DrawingNote = {
    ...{ id: 'n', text: 'mléčné sklo', anchor: { kind: 'opening', id: first!.id } },
    ...{ dxMm: 1000, dyMm: 1500 },
  };
  run(saveDrawingNote(note));
  run(issueDrawings({ id: 'r1', date: '2027-01-02', note: '', sheets: prints(draw()) }));
  expect(draw().sheets.every((x) => x.state === 'issued')).toBe(true);
  run(removeOpening({ id: first!.id }));
  const s = draw();
  expect(s.orphans).toEqual([note]);
  expect(s.sheets.find((x) => x.number === 'A101')!.state).toBe('changed');
  // druhé okno si značku nechá, i když první zmizelo
  const marks = openingSchedule(p).flatMap((g) => g.rows);
  expect(marks.find((r) => r.id === second!.id)!.mark).toBe('O02');
  expect(() => run(saveDrawingNote(note))).toThrow('v projektu není');
  expect(loadEdc(saveEdc(p, { assets: {} })).project.drawings).toEqual(p.drawings);
});

test('anonymní výkres nemá jméno, adresu ani název stavby', () => {
  const stamp = { author: 'Autor X', client: 'Klient Y', address: 'Ulice 1', checker: '' };
  run(setDrawingOptions({ stamp }));
  const text = (s: BuildingSet) => JSON.stringify(s.sheets);
  expect(text(draw())).toMatch(/Autor X.*Klient Y|Klient Y.*Autor X/);
  expect(text(draw({ anonymous: true }))).not.toMatch(/Autor X|Klient Y|Ulice 1|Dům A1/);
  expect(numbers(draw({ only: ['A301'] }))).toEqual(['A301']);
});
