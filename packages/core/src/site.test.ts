import { describe, expect, it } from 'vitest';
import { execute, editorCommand } from './command';
import {
  type DiaryInput,
  carryOver,
  diaryHours,
  diaryMissing,
  emptySite,
  hoursBetween,
  previousEntry,
  privateChanged,
  saveDiaryEntry,
  saveSite,
} from './site';
import { fixture } from './testing';

const at = '2026-12-28T08:00:00.000Z';
const entry = (c: Partial<DiaryInput> = {}): DiaryInput => ({
  date: '2026-12-28',
  work: 'Drážky',
  crew: '',
  weather: '',
  photos: [],
  invoiceIds: [],
  ...c,
});
const person = (c = {}) => ({
  id: 'p1',
  name: 'Jan',
  surname: 'Vzor',
  firm: '',
  from: '08:00',
  to: '16:30',
  hours: 8,
  kind: 'own' as const,
  ...c,
});

describe('karta stavby', () => {
  it('uloží místo na mapě, změnu zapíše a neplatné odmítne', () => {
    const save = (place?: { lat: number; lon: number }) =>
      saveSite({ card: { ...emptySite(), ...(place && { place }) }, at, author: 'Jan' });
    const { project, user } = fixture();
    const a = execute(project, save({ lat: 49.19522, lon: 16.60796 }), user).state;
    expect(a.site?.place).toEqual({ lat: 49.19522, lon: 16.60796 });
    expect(a.site?.log).toMatchObject([
      { field: 'place', before: '', after: '49.19522, 16.60796' },
    ]);
    expect(execute(a, save(), user).state.site?.place).toBeUndefined();
    expect(() => execute(a, save({ lat: 95, lon: 16 }), user)).toThrow('Neplatná');
  });

  it('zapíše jen skutečné změny a stejná karta nic nezmění', () => {
    const { project, user } = fixture();
    const card = { ...emptySite(), name: 'Dům', permitNo: '12/2026' };
    const a = execute(project, saveSite({ card, at, author: 'Jan' }), user).state;
    expect(a.site!.log.map((l) => l.field)).toEqual(['name', 'permitNo']);
    expect(execute(a, saveSite({ card, at, author: 'Jan' }), user).patches).toEqual([]);
    const party = { id: 'a', role: 'Dozor', name: 'Eva', duty: '', licence: 'X1', contact: '' };
    const b = execute(
      a,
      saveSite({ card: { ...card, name: 'Dům B', parties: [party] }, at, author: 'Eva' }),
      user,
    ).state;
    expect(b.site!.log.slice(2)).toEqual([
      { at, author: 'Eva', field: 'name', before: 'Dům', after: 'Dům B' },
      { at, author: 'Eva', field: 'parties', before: '', after: 'Dozor, Eva, X1' },
    ]);
    expect(privateChanged(a, b)).toBe(true);
  });
  it('odmítne neplatné údaje i shodná ID', () => {
    const { project, user } = fixture();
    const doc = { id: 'd', name: 'Projekt', where: '' };
    for (const bad of [{ permitDate: '31. 2.' }, { docs: [doc, doc] }, { name: 'x'.repeat(301) }])
      expect(() =>
        execute(project, saveSite({ card: { ...emptySite(), ...bad }, at, author: '' }), user),
      ).toThrow('Neplatná karta');
  });
  it('MCP ji bez souhlasu nezmění', () => {
    const data = { card: emptySite(), at, author: '' };
    expect(() => editorCommand('site.save', data)).toThrow('souhlas');
    expect(editorCommand('site.save', data, true).type).toBe('site.save');
  });
});

describe('denní zápis', () => {
  it('koncept smí být prázdný, hotový zápis potřebuje práci', () => {
    const { project, user } = fixture();
    const run = (c: Partial<DiaryInput>) =>
      execute(project, saveDiaryEntry(entry({ work: '', ...c })), user).state.diary!;
    expect(() => run({})).toThrow('Neplatný zápis');
    expect(run({ draft: true })).toHaveLength(1);
    const job = { id: 'j', text: 'Omítka', qty: 12, unit: 'm²', progress: '', roomId: null };
    expect(run({ jobs: [job] })[0]!.jobs![0]!.qty).toBe(12);
  });
  it('odmítne rozpor, cizí místnost a neplatný čas', () => {
    const { project, user } = fixture();
    const goods = { id: 'g', kind: 'used' as const, name: 'Cement', qty: 1, unit: 'ks', note: '' };
    const job = { id: 'j', text: 'A', qty: null, unit: '', progress: '', roomId: project.id };
    for (const bad of [
      { noGoods: true, goods: [goods] },
      { noMachinery: true, machinery: 'Bagr' },
      { jobs: [job] },
      { people: [person({ from: '25:00' })] },
      { people: [person(), person()] },
    ])
      expect(() => execute(project, saveDiaryEntry(entry(bad)), user)).toThrow('Neplatný zápis');
  });
  it('hodiny odděleně, i přes půlnoc, bez konceptů', () => {
    expect(hoursBetween('08:00', '16:30')).toBe(8.5);
    expect(hoursBetween('22:00', '02:00')).toBe(4);
    expect(hoursBetween('', '02:00')).toBeNull();
    const people = [person(), person({ id: 'p2', kind: 'paid', hours: 5 })];
    expect(diaryHours([{ people }, { people, draft: true }, {}])).toEqual({ own: 8, paid: 5 });
  });
  it('převezme jen opakující se údaje z posledního hotového zápisu', () => {
    const { project, user } = fixture();
    let p = project;
    for (const c of [
      { date: '2026-12-20', dust: 'Kropení' },
      { date: '2026-12-22', people: [person()], weather: 'Déšť', noMachinery: true },
      { date: '2026-12-23', draft: true },
      { date: '2026-12-30' },
    ])
      p = execute(p, saveDiaryEntry(entry(c)), user).state;
    const last = previousEntry(p.diary!, '2026-12-28')!;
    expect(last.date).toBe('2026-12-22');
    const carried = carryOver(last);
    expect(carried).toMatchObject({ noMachinery: true, people: [{ surname: 'Vzor' }] });
    expect(carried).not.toHaveProperty('weather');
    expect(carried).not.toHaveProperty('work');
    expect(previousEntry(p.diary!, '2026-12-01')).toBeNull();
  });
  it('upozorní na chybějící údaje; výslovné „bez dodávek“ stačí', () => {
    expect(diaryMissing(entry())).toEqual([
      'author',
      'people',
      'weather',
      'siteState',
      'goods',
      'machinery',
      'dust',
      'access',
    ]);
    expect(
      diaryMissing(
        entry({
          author: 'Jan',
          people: [person({ hours: 0 })],
          weather: 'Jasno',
          siteState: 'Uklizeno',
          noGoods: true,
          noMachinery: true,
          dust: 'Vysavač',
          access: 'Volná',
        }),
      ),
    ).toEqual(['hours']);
  });
});
