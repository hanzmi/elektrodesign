import { beforeEach, describe, expect, it } from 'vitest';
import { type Command, execute, privateCommand } from './command';
import { directory, emptyContact, saveContact } from './contacts';
import {
  type CareInput,
  type MeterInput,
  careCalendar,
  careHints,
  careRows,
  meterUse,
  removeCare,
  removeMeter,
  saveCare,
  saveMeter,
} from './house-care';
import { createSeededIdGenerator } from './ids';
import { type Project, createProject } from './model';
import { upcoming } from './site-stages';

const TODAY = '2026-06-10';
let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const done = (date: string, note = '') => ({ id: ids.next(), date, who: '', note });
const care = (c: Partial<CareInput> = {}) => {
  run(
    saveCare({
      name: 'Servis kotle',
      note: '',
      everyMonths: 12,
      firstOn: '',
      responsible: 'Topenář Novák',
      floorId: null,
      roomId: null,
      wallId: null,
      point: null,
      log: [],
      ...c,
    }),
  );
  return p.care!.at(-1)!;
};
const read = (date: string, value: number, newStart: number | null = null) => ({
  id: ids.next(),
  date,
  value,
  newStart,
});
const meter = (readings: MeterInput['readings']) => {
  run(saveMeter({ name: 'Elektroměr', number: '', unit: 'kWh', note: '', readings }));
  return p.meters!.at(-1)!;
};
beforeEach(() => {
  ids = createSeededIdGenerator(9);
  p = createProject({ name: 'Dům' }, ids);
});

describe('údržba', () => {
  it('příští termín počítá od posledního provedení, ne od prvního zápisu v seznamu', () => {
    care({ firstOn: '2025-01-01', log: [done('2026-01-31'), done('2025-01-31')] });
    expect(careRows(p, TODAY)[0]).toMatchObject({
      last: '2026-01-31',
      next: '2027-01-31',
      state: 'planned',
    });
  });

  it('konec měsíce se nepřelije do dalšího', () => {
    care({ everyMonths: 1, log: [done('2026-01-31')] });
    expect(careRows(p, TODAY)[0]).toMatchObject({ next: '2026-02-28', state: 'late' });
  });

  it('bez provedení platí zadaný první termín, bez něj je položka bez termínu', () => {
    care({ firstOn: '2026-07-01' });
    care({ name: 'Bez termínu' });
    expect(careRows(p, TODAY).map((r) => [r.care.name, r.next, r.state])).toEqual([
      ['Servis kotle', '2026-07-01', 'soon'],
      ['Bez termínu', '', 'noDate'],
    ]);
  });

  it('jednorázová položka je po provedení hotová', () => {
    care({ everyMonths: null, firstOn: '2026-05-01', log: [done('2026-05-03')] });
    expect(careRows(p, TODAY)[0]).toMatchObject({ next: '', state: 'done' });
  });

  it('blížící se a zmeškaná údržba je v přehledu, vzdálená ne', () => {
    care({ firstOn: '2026-06-01' });
    care({ name: 'Za rok', firstOn: '2027-06-01' });
    expect(upcoming(p, TODAY)).toEqual([
      expect.objectContaining({ kind: 'care', name: 'Servis kotle', late: true }),
    ]);
  });

  it('odmítne neplatný interval, dvojí záznam a neexistující položku', () => {
    expect(() => care({ everyMonths: 0 })).toThrow('Neplatná údržba');
    const x = done('2026-01-01');
    expect(() => care({ log: [x, x] })).toThrow('Neplatná údržba');
    expect(() => run(removeCare({ id: ids.next() }))).toThrow('nenalezena');
    const c = care();
    run(removeCare({ id: c.id }));
    expect(p.care).toEqual([]);
  });

  it('jméno z údržby najde adresář', () => {
    care();
    run(saveContact({ ...emptyContact(), name: 'Topenář Novák' }));
    expect(directory(p).contacts[0]!.mentions[0]).toMatchObject({ kind: 'care' });
  });

  it('je to soukromý údaj', () => {
    expect(['care.save', 'care.remove', 'meter.save', 'meter.remove'].every(privateCommand)).toBe(
      true,
    );
  });

  it('kalendář má opakování, konec měsíce a zakódované znaky', () => {
    care({ name: 'Filtry; přívod, odvod', firstOn: '2026-08-31', everyMonths: 3 });
    care({ name: 'Bez termínu' });
    const ics = careCalendar(p, TODAY, 'Dům');
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain('SUMMARY:Filtry\\; přívod\\, odvod');
    expect(ics).toContain('DTSTART;VALUE=DATE:20260831\r\n');
    expect(ics).toContain('RRULE:FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=28,29,30,31;BYSETPOS=-1\r\n');
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });

  it('zmeškaný termín dá do kalendáře na dnešek', () => {
    care({ firstOn: '2026-01-15', everyMonths: 12 });
    const ics = careCalendar(p, TODAY, 'Dům');
    expect(ics).toContain('DTSTART;VALUE=DATE:20260610');
    expect(ics).toContain('RRULE:FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=10');
  });

  it('napoví jen to, co v projektu je a v údržbě ještě není', () => {
    expect(careHints(p)).toEqual([]);
    p = { ...p, energy: { ...p.energy, pv: [{}] } as never };
    expect(careHints(p)).toEqual(['pv']);
  });
});

describe('měřiče', () => {
  it('spotřeba mezi odečty, na den a po letech podle dní', () => {
    const m = meter([read('2026-01-11', 1200), read('2025-12-22', 1000)]);
    const use = meterUse(m);
    expect(use.periods).toEqual([
      { from: '2025-12-22', to: '2026-01-11', days: 20, used: 200, perDay: 10 },
    ]);
    expect(use.years).toEqual([
      { year: 2025, days: 10, used: 100 },
      { year: 2026, days: 10, used: 100 },
    ]);
  });

  it('po výměně měřiče pokračuje od počátečního stavu nového', () => {
    const m = meter([
      read('2026-01-01', 5000),
      read('2026-01-11', 5100, 3),
      read('2026-01-21', 103),
    ]);
    expect(meterUse(m).periods.map((x) => x.used)).toEqual([100, 100]);
  });

  it('nižší stav bez výměny a dva odečty v jeden den odmítne', () => {
    expect(() => meter([read('2026-01-01', 10), read('2026-02-01', 9)])).toThrow('nižší');
    expect(() => meter([read('2026-01-01', 10), read('2026-01-01', 12)])).toThrow('jeden den');
  });

  it('jeden odečet ještě spotřebu nedá, měřič jde smazat', () => {
    const m = meter([read('2026-01-01', 10)]);
    expect(meterUse(m)).toEqual({ periods: [], years: [] });
    run(removeMeter({ id: m.id }));
    expect(p.meters).toEqual([]);
  });
});
