import { describe, expect, it } from 'vitest';
import { ROOM_TEMPLATES } from '../../packages/catalog/src/index';
import { parseCsv } from '../../packages/catalog/src/csv';
import {
  etsDpt,
  groupAddressCsv,
  groupAddressXml,
  knxPlanCommands,
  planKnx,
  setGroupAddress,
} from '../../packages/electrical/src/index';
import { type XmlElement, parseXml } from '../../packages/io/src/index';
import { buildKnxHouse, itemOf } from './house';

/** Název s diakritikou, uvozovkami, značkami, čárkou a středníkem. */
const NASTY = 'Příliš žluťoučký kůň "1" <A&B>, úpěl; ďábelské \'ódy\'';

function exported() {
  const s = buildKnxHouse();
  s.run(
    setGroupAddress({
      target: { kind: 'channel', panelDeviceId: s.panel['AK2']!, channel: 1 },
      function: 'switch',
      role: 'light.switch',
      address: '1/0/9',
      name: NASTY,
      dpt: '1.001',
    }),
  );
  for (const c of knxPlanCommands(
    planKnx(s.p, { groupAddresses: 'all' }, { itemOf, ids: s.ids, templates: ROOM_TEMPLATES }),
  ))
    s.run(c);
  return s.p;
}
/** Obsah exportu: adresa → název a datový typ. */
type Content = Map<string, [name: string, dpt: string]>;
const modelContent = (p: ReturnType<typeof exported>): Content =>
  new Map(Object.values(p.groupAddresses).map((g) => [g.address, [g.name, etsDpt(g.dpt!)]]));
const sorted = (c: Content) => [...c].sort(([a], [b]) => (a < b ? -1 : 1));
/** Zápis do bajtů UTF-8 a zpět, jako stažený soubor. */
const bytes = (text: string) =>
  new TextDecoder('utf-8', { fatal: true }).decode(new TextEncoder().encode(text));

describe('export skupinových adres', () => {
  it('CSV jde načíst zpět se stejným obsahem', () => {
    const p = exported();
    const csv = groupAddressCsv(p, { itemOf });
    // značka UTF-8, podle které ETS a Excel poznají češtinu
    expect([...new TextEncoder().encode(csv).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const [head, ...rows] = parseCsv(bytes(csv), ',').map((r) => r.cells);
    expect(head).toEqual([
      'Group name',
      'Address',
      'Central',
      'Unfiltered',
      'Description',
      'DatapointType',
      'Security',
    ]);
    expect(rows.every((r) => r.length === 7)).toBe(true);
    const content: Content = new Map(
      rows.filter((r) => !r[1]!.includes('-')).map((r) => [r[1]!, [r[0]!, r[5]!]]),
    );
    expect(sorted(content)).toEqual(sorted(modelContent(p)));
    const groups = new Map(rows.filter((r) => r[1]!.includes('-')).map((r) => [r[1], r[0]]));
    expect(groups.get('1/-/-')).toBe('Osvětlení');
    expect(groups.get('2/1/-')).toBe('krok/stop');
    expect(groups.get('3/0/-')).toBe('stav kontaktu');
  });

  it('XML jde načíst zpět se stejným obsahem a platnými rozsahy', () => {
    const p = exported();
    const xml = groupAddressXml(p, { itemOf });
    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"')).toBe(true);
    const root = parseXml(bytes(xml));
    expect(root.name).toBe('GroupAddress-Export');
    expect(root.attrs['xmlns']).toBe('http://knx.org/xml/ga-export/01');
    const content: Content = new Map();
    const raw = (a: string) => {
      const [x, y, z] = a.split('/').map(Number) as [number, number, number];
      return x * 2048 + y * 256 + z;
    };
    const inside = (e: XmlElement, n: number) =>
      Number(e.attrs['RangeStart']) <= n && n <= Number(e.attrs['RangeEnd']);
    for (const main of root.children) {
      expect(main.name).toBe('GroupRange');
      for (const middle of main.children)
        for (const g of middle.children) {
          const { Name, Address, DPTs } = g.attrs;
          expect(inside(main, raw(Address!)) && inside(middle, raw(Address!))).toBe(true);
          content.set(Address!, [Name!, DPTs!]);
        }
    }
    expect(sorted(content)).toEqual(sorted(modelContent(p)));
    const light = root.children[0]!;
    expect(light.attrs).toEqual({ Name: 'Osvětlení', RangeStart: '2048', RangeEnd: '4095' });
    expect(light.children[1]!.attrs).toEqual({
      Name: 'relativní stmívání',
      RangeStart: '2304',
      RangeEnd: '2559',
    });
  });

  it('popis nese poznámku k ověření a stisky kláves i z druhého kanálu pásku', () => {
    const p = exported();
    const rows = parseCsv(groupAddressCsv(p, { itemOf }), ',').map((r) => r.cells);
    const text = (address: string) => rows.find((r) => r[1] === address)![4]!;
    expect(text('1/3/9')).toBe('ověřit podle přístroje');
    const dims = rows.filter((r) => /^1\/1\/\d/.test(r[1]!) && r[0]!.includes('CCT'));
    expect(dims.map((r) => r[4]).join()).toMatch(/klávesa 4.*klávesa 1|klávesa 1.*klávesa 4/);
  });

  it('starší struktura funkce / podlaží se exportuje jako dřív', () => {
    const s = buildKnxHouse();
    s.run(
      setGroupAddress({
        target: { kind: 'channel', panelDeviceId: s.panel['AK2']!, channel: 1 },
        function: 'switch',
        address: '1/0/1',
        name: 'Zádveří',
      }),
    );
    expect(groupAddressCsv(s.p)).toBe(
      '\uFEFF"Group name","Address","Central","Unfiltered","Description","DatapointType","Security"\r\n' +
        '"Spínání","1/-/-","","","","","Auto"\r\n' +
        '"1.NP","1/0/-","","","","","Auto"\r\n' +
        '"Zádveří","1/0/1","","","","DPST-1-1","Auto"\r\n',
    );
  });
});
