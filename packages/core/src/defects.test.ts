import { beforeEach, describe, expect, it } from 'vitest';
import { type Command, execute } from './command';
import { addFloor } from './commands';
import { contactOf, directory, emptyContact, saveContact } from './contacts';
import { removeContract, saveContract } from './contracts';
import { type DefectInput, defectOverview, defectRows, removeDefect, saveDefect } from './defects';
import { type Id, createSeededIdGenerator } from './ids';
import { type Project, createProject } from './model';
import { upcoming } from './site-stages';

const TODAY = '2026-06-10';
let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const blank: DefectInput = {
  name: 'Prasklá dlaždice',
  note: '',
  trade: 'structure',
  floorId: null,
  roomId: null,
  wallId: null,
  point: null,
  responsible: 'Obkladač Malý',
  contractId: null,
  foundOn: '2026-06-01',
  due: '',
  fixedOn: '',
  acceptedOn: '',
  photos: [],
};
const add = (c: Partial<DefectInput> = {}) => {
  run(saveDefect({ ...blank, ...c }));
  return p.defects!.at(-1)!;
};
beforeEach(() => {
  ids = createSeededIdGenerator(5);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
});

describe('vady', () => {
  it('projde opravou a převzetím, pořadí i data hlídá', () => {
    const d = add({ due: '2026-06-05' });
    expect(defectRows(p, TODAY)[0]).toMatchObject({ state: 'open', late: true });
    expect(() => run(saveDefect({ ...d, acceptedOn: TODAY }))).toThrow('jen opravenou');
    expect(() => run(saveDefect({ ...d, fixedOn: '2026-05-01' }))).toThrow('dřív');
    run(saveDefect({ ...d, fixedOn: '2026-06-08' }));
    expect(defectOverview(p, TODAY)).toEqual({ total: 1, open: 0, late: 0, toAccept: 1 });
    run(saveDefect({ ...d, fixedOn: '2026-06-08', acceptedOn: TODAY }));
    expect(defectRows(p, TODAY)[0]!.state).toBe('accepted');
    run(removeDefect({ id: d.id }));
    expect(p.defects).toEqual([]);
  });

  it('místo smazané z výkresu zůstane, neexistující nejde zadat', () => {
    const d = add({ floorId });
    expect(() => add({ floorId: ids.next() })).toThrow('Místo vady');
    p = { ...p, floors: {}, floorOrder: [] };
    run(saveDefect({ ...d, note: 'x' }));
    expect(p.defects![0]!.floorId).toBe(floorId);
  });

  it('smlouvu s vadami nejde smazat', () => {
    run(
      saveContract({
        name: 'Obklady',
        supplier: 'Obkladač Malý',
        contact: '',
        number: '',
        signedOn: '',
        dueOn: '',
        doneOn: '',
        stageId: null,
        tenderId: null,
        cents: 100,
        vat: 'incl',
        vatPct: null,
        warranty: '',
        note: '',
      }),
    );
    const contractId = p.contracts![0]!.id;
    const d = add({ contractId });
    expect(() => run(removeContract({ id: contractId }))).toThrow('vady');
    run(saveDefect({ ...d, contractId: null }));
    run(removeContract({ id: contractId }));
    expect(() => run(saveDefect({ ...d, contractId }))).toThrow('Smlouva nenalezena');
  });

  it('seznam obsahuje i vady z kontrol, neopravené podle termínu první', () => {
    add({ name: 'B', due: '2026-07-01' });
    add({ name: 'A', due: '2026-06-20' });
    add({ name: 'Hotová', fixedOn: '2026-06-02' });
    p = {
      ...p,
      inspections: [
        {
          id: ids.next(),
          date: '2026-05-01',
          floorId,
          roomId: null,
          wallId: null,
          defects: [{ id: 'x', text: 'Z kontroly', responsible: '', fixedOn: '' }],
        },
      ],
    } as unknown as Project;
    expect(defectRows(p, TODAY).map((r) => r.name)).toEqual(['A', 'B', 'Z kontroly', 'Hotová']);
  });

  it('termín připomene přehled a vada je u kontaktu', () => {
    add({ due: '2026-06-05' });
    expect(upcoming(p, TODAY)).toMatchObject([{ kind: 'defect', late: true }]);
    run(saveContact({ ...emptyContact(), name: 'Obkladač Malý' }));
    expect(directory(p).contacts[0]!.mentions).toMatchObject([{ kind: 'defect', open: true }]);
    expect(contactOf(p, 'obkladač malý')).toBeDefined();
  });
});
