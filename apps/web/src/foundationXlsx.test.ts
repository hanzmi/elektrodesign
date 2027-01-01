import {
  type Command,
  type Project,
  createSeededIdGenerator,
  execute,
  saveEarthRule,
  setFoundation,
  setMaterialPrice,
} from '@ed/core';
import { foundationReport, foundationRevision } from '@ed/electrical';
import { foundationTakeoff } from '@ed/geometry';
import { type XlsxSheet, readXlsx } from '@ed/io';
import { setEarthClamps } from '@ed/services';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildClampHouse, nodeAt } from '../../../fixtures/clamps/clamps';
import { buildHouseKg } from '../../../fixtures/pipework/house-kg';
import { buildHouseA } from '../../../fixtures/foundation/house-a';
import { foundationFileName, foundationSheets, foundationWorkbook } from './export/foundation-xlsx';
import i18n from './i18n';

const { t } = i18n;
let p: Project;
const now = new Date('2026-12-31T10:00:00Z');
const ids = createSeededIdGenerator(9);
const run = (q: Project, c: Command) => execute(q, c, { ids, actor: 'user' }).state;
const make = (q: Project, o: Partial<Parameters<typeof foundationSheets>[1]> = {}) =>
  foundationSheets(q, { stage: null, prices: false, ...o }, t, now);
const sheet = (list: XlsxSheet[], name: string) => list.find((x) => x.name === name);
/** Hodnoty sloupce podle hlavičky. */
const col = (s: XlsxSheet, head: string) => {
  const i = s.rows[0]!.indexOf(head);
  expect(i, head).toBeGreaterThanOrEqual(0);
  return s.rows.slice(1).map((r) => r[i]);
};
const sum = (v: unknown[]) => v.reduce<number>((n, x) => n + (typeof x === 'number' ? x : 0), 0);

beforeAll(() => {
  p = buildHouseA();
});

describe('nákupní sešit základů', () => {
  it('montáž potrubí vede i na odbočku a zůstává mimo číslované etapy', () => {
    const kg = buildHouseKg();
    const list = make(kg);
    const mount = sheet(list, 'Montáž potrubí')!;
    expect(col(mount, 'Značka')).toHaveLength(8);
    expect(col(mount, 'Předchozí díl').at(-1)).toBe('K1.3');
    expect(col(mount, 'Jeho konec').at(-1)).toBe(3);
    const ends = sheet(list, 'Konce potrubí')!;
    expect(col(ends, 'Protější díl')).toContain('K1.8');
    expect(col(ends, 'Dno (mm nad ±0)').some((x) => typeof x === 'number')).toBe(true);
    expect(sheet(make(kg, { stage: 1 }), 'Montáž potrubí')).toBeUndefined();
    expect(sheet(make(kg, { stage: 'none' }), 'Montáž potrubí')).toEqual(mount);
  });
  it('nákup odpovídá výkazu a zdroje dávají jeho čisté množství', () => {
    const list = make(p);
    const rows = foundationReport(p).rows;
    const buy = sheet(list, 'Nákup')!;
    expect(col(buy, 'K nákupu')).toEqual(
      rows.filter((r) => !r.cost.work).map((r) => expect.closeTo(r.cost.buyQty, 3)),
    );
    const sources = sheet(list, 'Zdroje množství')!;
    expect(sum(col(sources, 'Množství'))).toBeCloseTo(
      rows.reduce((n, r) => n + r.line.qty, 0),
      1,
    );
    expect(col(sources, 'Část')).toEqual(expect.arrayContaining(['Pas · P1 · Obvodový pas']));
  });
  it('řezy a tabule sedí s plány a značky jsou jedinečné', () => {
    const list = make(p);
    expect(sheet(list, 'Síť S1')!.rows.filter((r) => String(r[0]).startsWith('S1-T'))).toHaveLength(
      4,
    );
    const earth = sheet(list, 'Dělení vodičů')!;
    const rolls = earth.rows.filter((r) => String(r[0]).startsWith('Z2-R'));
    expect(rolls.filter((r) => r[3] === 15)).toHaveLength(rolls.length);
    expect(new Set(col(earth, 'Číslo')).size).toBe(earth.rows.length - 1);
    const bars = sheet(list, 'Výztuž')!;
    const metres = foundationReport(p).rows.find((r) => r.line.key.includes('rebar'))!.line.qty;
    expect(sum(col(bars, 'Hmotnost (kg)'))).toBeCloseTo(metres, 1);
  });
  it('etapa nechá jen své části a čisté množství jen za ni', () => {
    const list = make(p, { stage: 1 });
    expect(new Set(col(sheet(list, 'Zdroje množství')!, 'Etapa'))).toEqual(new Set([1]));
    expect(sheet(list, 'Síť S1')).toBeUndefined();
    expect(col(sheet(list, 'Nákup')!, 'Čisté množství')).toContain(8.75);
    expect(sheet(list, 'Přehled')!.rows).toContainEqual(['Etapa', 'etapa 1']);
  });
  it('ceny jsou jen na vlastním listu a jdou vynechat', () => {
    const key = foundationReport(p).rows[0]!.line.key;
    const q = run(p, setMaterialPrice({ key, price: 1234 }));
    expect(sheet(make(q), 'Ceny')).toBeUndefined();
    expect(JSON.stringify(make(q))).not.toContain('1234');
    expect(col(sheet(make(q, { prices: true }), 'Ceny')!, 'Cena za jednotku (Kč)')).toContain(1234);
  });
  it('po změně desky není síť hotová a sešit je rozpracovaný s jinou revizí', () => {
    const f = p.foundation!;
    const q = run(
      p,
      setFoundation({
        outline: {
          kind: 'own',
          polygons: [
            [
              { x: 0, y: 0 },
              { x: 5000, y: 0 },
              { x: 5000, y: 3000 },
              { x: 0, y: 3000 },
            ],
          ],
        },
      }),
    );
    expect(foundationTakeoff(q).slab!.areaM2).toBe(15);
    expect(f.meshes[0]!.pieces).toEqual(q.foundation!.meshes[0]!.pieces);
    expect(foundationRevision(q)).not.toBe(foundationRevision(p));
    const mesh = sheet(make(q), 'Síť S1')!;
    expect(mesh.rows.at(-1)![0]).toBe('Rozpracováno');
    expect(sheet(make(q), 'Přehled')!.rows[0]![1]).toBe('Rozpracováno');
    expect(foundationFileName(q, 'Nákup', t)).toBe('Nákup – Rozpracováno');
  });
  it('revize se nemění cenou ani uložením a prázdný projekt vydá jen přehled', () => {
    const q = JSON.parse(JSON.stringify(p)) as Project;
    expect(foundationRevision(q)).toBe(foundationRevision(p));
    const key = foundationReport(p).rows[0]!.line.key;
    expect(foundationRevision(run(p, setMaterialPrice({ key, price: 5 })))).toBe(
      foundationRevision(p),
    );
    const empty = { ...p, routes: {}, routeEdges: {}, routeNodes: {} } as Project;
    delete empty.foundation;
    delete empty.earthwork;
    expect(make(empty).map((x) => x.name)).toEqual(['Přehled']);
    expect(make(empty)[0]!.rows[0]![1]).toBe('Rozpracováno');
  });
  it('svorky mají vlastní list, objednává se jen osazená a požadavek nese původ', () => {
    const house = buildClampHouse();
    const nodeId = nodeAt(house.get(), 2000);
    house.run(setEarthClamps({ nodeId, fitted: { B: false } }));
    const q = house.run(saveEarthRule({ name: 'Dvě svorky', joints: ['splice'], value: 2 }));
    const list = make(q);
    expect(col(sheet(list, 'Spoje uzemnění')!, 'Kusů')).toEqual([1, 2]);
    const clamps = sheet(list, 'Svorky ve spojích')!;
    expect(col(clamps, 'Značka')).toEqual(['U1-A', 'U1-B', 'U2-A', 'U2-B']);
    expect(col(clamps, 'Osa od začátku (mm)')).toEqual([50, 150, 50, 150]);
    expect(col(clamps, 'Výsledek a zbývající kontroly')[0]).toContain('Normový požadavek neověřen');
    expect(col(sheet(list, 'Požadavky na spoje')!, 'Původ')).toEqual(['Projekt']);
  });
  it('soubor XLSX zachová čísla jako čísla a češtinu', () => {
    const back = readXlsx(foundationWorkbook(p, { stage: null, prices: true }, t, now));
    expect(back.map((x) => x.name)).toEqual(make(p, { prices: true }).map((x) => x.name));
    const flat = back.flatMap((x) => x.rows.flat());
    expect(flat).toContain('Štěrk 16/32');
    expect(flat).toContain(8.75);
    for (const { name } of back) expect(name.length).toBeLessThanOrEqual(31);
  });
});
