import { beforeEach, describe, expect, it } from 'vitest';
import type { Command } from './command';
import { execute } from './command';

import {
  type ContactInput,
  contactOf,
  directory,
  emptyContact,
  removeContact,
  saveContact,
  validCompanyNo,
} from './contacts';
import { createSeededIdGenerator } from './ids';
import { type Project, createProject } from './model';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const add = (c: Partial<ContactInput>) => run(saveContact({ ...emptyContact(), ...c }));

beforeEach(() => {
  ids = createSeededIdGenerator(3);
  p = createProject({ name: 'Dům' }, ids);
  const invoice = { number: '1', date: '2026-05-01', amount: 100, paid: 0 };
  p = {
    ...p,
    invoices: [
      { ...invoice, id: ids.next(), supplier: 'Střechy  Novák' },
      { ...invoice, id: ids.next(), supplier: 'Okna s.r.o.', number: '2' },
    ],
    siteStages: [
      {
        id: 's',
        name: 'Střecha',
        state: 'active',
        from: '',
        to: '',
        note: '',
        tasks: [
          { id: 'a', text: 'Latě', due: '2026-06-01', done: false, who: 'střechy novák' },
          { id: 'b', text: 'Žlaby', due: '', done: true },
        ],
      },
    ],
  } as unknown as Project;
});

describe('adresář', () => {
  it('spojí kontakt se záznamy podle jména bez ohledu na velikost písmen a mezery', () => {
    expect(directory(p).loose.map((x) => x.name)).toEqual(['Okna s.r.o.', 'střechy novák']);
    add({ name: 'Střechy Novák', phone: '123' });
    const d = directory(p);
    expect(d.loose.map((x) => x.name)).toEqual(['Okna s.r.o.']);
    expect(d.contacts[0]!.mentions.map((m) => [m.kind, m.open])).toEqual([
      ['task', true],
      ['invoice', false],
    ]);
    expect(contactOf(p, ' STŘECHY novák ')?.phone).toBe('123');
  });

  it('přejmenování doklady nezmění a vazba zůstane', () => {
    add({ name: 'Střechy Novák' });
    const [c] = p.contacts!;
    const bills = p.invoices;
    run(saveContact({ ...c!, name: 'Novák a syn' }));
    expect(p.invoices).toBe(bills);
    expect(p.contacts![0]).toMatchObject({ name: 'Novák a syn', aliases: ['Střechy Novák'] });
    expect(directory(p).contacts[0]!.mentions).toHaveLength(2);
    // návrat k původnímu jménu ho nenechá dvakrát
    run(saveContact({ ...p.contacts![0]!, name: 'Střechy Novák' }));
    expect(p.contacts![0]!.aliases).toEqual([]);
  });

  it('jiné podoby jména jde připojit, stejné jméno dvakrát ne', () => {
    add({ name: 'Střechy Novák', aliases: ['Okna s.r.o.'] });
    expect(directory(p).loose).toEqual([]);
    expect(() => add({ name: 'okna  S.R.O.' })).toThrow('už v adresáři je');
    expect(() => add({ name: ' ' })).toThrow('Neplatný kontakt');
  });

  it('smazaný kontakt vrátí jména mezi nezařazená', () => {
    add({ name: 'Střechy Novák' });
    run(removeContact({ id: p.contacts![0]!.id }));
    expect(directory(p).loose).toHaveLength(2);
    expect(() => run(removeContact({ id: ids.next() }))).toThrow('nenalezen');
  });
});

it('IČO kontroluje délku a kontrolní číslici', () => {
  expect(['', '27074358', '270 743 58', '00006947'].map(validCompanyNo)).toEqual([
    true,
    true,
    true,
    true,
  ]);
  expect(['27074359', '1234', 'abcdefgh'].map(validCompanyNo)).toEqual([false, false, false]);
});
