import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { DOC_NOTICE_DAYS, addMonths } from './contracts';
import { type Id, isId } from './ids';
import type { Project } from './model';

/**
 * Správa hotového domu: pravidelná údržba s historií a odečty měřičů.
 * Lhůty ani intervaly aplikace nezná, zadává je uživatel podle návodu výrobce, revize nebo předpisu.
 */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const line = z.string().trim().max(300);
const text = z.string().trim().max(4000);
const day = z.iso.date();
const unique = (rows: readonly { id: string }[]) =>
  new Set(rows.map((r) => r.id)).size === rows.length;

const careData = z.strictObject({
  name: line.min(1),
  note: text,
  /** Opakování v měsících; null = jednorázová práce. */
  everyMonths: z.number().int().min(1).max(600).nullable(),
  /** První termín, platí, dokud práce nebyla ani jednou provedená. */
  firstOn: day.or(z.literal('')),
  /** Kdo práci dělá. */
  responsible: line,
  floorId: id.nullable(),
  roomId: id.nullable(),
  wallId: id.nullable(),
  /** Bod v půdorysu podlaží, mm. */
  point: z.strictObject({ x: z.number(), y: z.number() }).nullable(),
  /** Provedené práce. */
  log: z
    .array(z.strictObject({ id, date: day, who: line, note: text }))
    .max(1000)
    .refine(unique),
});
export const careSchema = careData.extend({ id });
export type Care = z.infer<typeof careSchema>;
const careInput = careData.extend({ id: id.optional() });
export type CareInput = z.infer<typeof careInput>;

export const saveCare = defineCommand<CareInput>(
  'care.save',
  (draft, input, ctx) => {
    const parsed = careInput.safeParse(input);
    if (!parsed.success) throw new CommandError('Neplatná údržba');
    const v = parsed.data;
    const list = (draft.care ??= []);
    const index = v.id ? list.findIndex((x) => x.id === v.id) : -1;
    if (v.id && index < 0) throw new CommandError('Údržba nenalezena');
    const old = list[index];
    // místo smazané z výkresu u údržby zůstane, nový odkaz na ně nevznikne
    for (const [key, map] of [
      ['floorId', draft.floors],
      ['roomId', draft.rooms],
      ['wallId', draft.walls],
    ] as const) {
      const to = v[key];
      if (to && !(map as Record<Id, unknown>)[to] && to !== old?.[key])
        throw new CommandError('Místo údržby ve výkresu není');
    }
    const next: Care = { ...v, id: v.id ?? ctx.ids.next() };
    if (old) list[index] = next;
    else list.push(next);
  },
  careInput,
);
export const removeCare = defineCommand<{ id: Id }>(
  'care.remove',
  (draft, { id: careId }) => {
    if (!draft.care?.some((x) => x.id === careId)) throw new CommandError('Údržba nenalezena');
    draft.care = draft.care.filter((x) => x.id !== careId);
  },
  z.strictObject({ id }),
);

export type CareState = 'late' | 'soon' | 'planned' | 'noDate' | 'done';
export interface CareRow {
  care: Care;
  /** Den posledního provedení; prázdné = ještě ne. */
  last: string;
  /** Příští termín; prázdné = není z čeho ho určit nebo je hotovo. */
  next: string;
  state: CareState;
}
const inDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 864e5).toISOString().slice(0, 10);

/** Údržba od nejbližšího termínu; bez termínu a hotové na konci. */
export function careRows(p: Pick<Project, 'care'>, today: string): CareRow[] {
  const notice = inDays(today, DOC_NOTICE_DAYS);
  const rank = { late: 0, soon: 0, planned: 0, noDate: 1, done: 2 };
  return (p.care ?? [])
    .map((care): CareRow => {
      const last = care.log.reduce((max, x) => (x.date > max ? x.date : max), '');
      const next = !last ? care.firstOn : care.everyMonths ? addMonths(last, care.everyMonths) : '';
      const state = !next
        ? last && !care.everyMonths
          ? 'done'
          : 'noDate'
        : next < today
          ? 'late'
          : next <= notice
            ? 'soon'
            : 'planned';
      return { care, last, next, state };
    })
    .sort((a, b) => rank[a.state] - rank[b.state] || a.next.localeCompare(b.next));
}
/** Zmeškaná a blížící se údržba pro přehled. */
export const careDates = (p: Project, today: string) =>
  careRows(p, today)
    .filter((r) => r.state === 'late' || r.state === 'soon')
    .map((r) => ({
      kind: 'care' as const,
      id: r.care.id as string,
      name: r.care.name,
      date: r.next,
    }));

export const CARE_HINTS = ['ventilation', 'heatSource', 'rcd', 'pv', 'battery', 'alarm'] as const;
export type CareHint = (typeof CARE_HINTS)[number];
/** Zařízení z projektu, která obvykle potřebují péči. Interval zadá uživatel. */
export function careHints(p: Project): CareHint[] {
  const has: Record<CareHint, boolean> = {
    ventilation: Object.values(p.units).some((u) => u.kind === 'ahu'),
    heatSource: !!p.heat?.source,
    rcd: Object.values(p.panelDevices).some((d) => d.kind === 'rcd' || d.kind === 'rcbo'),
    pv: !!p.energy?.pv?.length,
    battery: !!p.energy?.battery,
    alarm: Object.keys(p.alarmZones).length > 0,
  };
  return CARE_HINTS.filter((k) => has[k]);
}

/** Text do pole iCalendar: řídicí znaky a zalomení řádku po 75 bajtech podle RFC 5545. */
const escaped = (s: string) =>
  s
    .replace(/[\\;,]/g, (c) => `\\${c}`)
    .replace(/\r?\n/g, '\\n')
    .replace(/\r/g, '');
function folded(row: string): string {
  const out: string[] = [];
  let part = '';
  let size = 0;
  for (const char of row) {
    const bytes = new TextEncoder().encode(char).length;
    if (size + bytes > 75) {
      out.push(part);
      part = ' ';
      size = 1;
    }
    part += char;
    size += bytes;
  }
  return [...out, part].join('\r\n');
}
/** Příští termíny údržby jako kalendář .ics; zmeškaný termín je dnes. */
export function careCalendar(p: Pick<Project, 'care'>, today: string, name: string): string {
  const compact = (date: string) => date.replaceAll('-', '');
  const events = careRows(p, today)
    .filter((r) => r.next)
    .flatMap(({ care, next }) => {
      const date = next < today ? today : next;
      const dayNo = Number(date.slice(8));
      // 31. v kratším měsíci je jeho poslední den, bez BYSETPOS by se měsíc přeskočil
      const days =
        dayNo > 28
          ? `${Array.from({ length: dayNo - 27 }, (_, i) => 28 + i).join(',')};BYSETPOS=-1`
          : `${dayNo}`;
      const description = [care.responsible, care.note].filter(Boolean).join('\n');
      return [
        'BEGIN:VEVENT',
        `UID:${care.id}@stavonaut`,
        `DTSTAMP:${compact(today)}T000000Z`,
        `DTSTART;VALUE=DATE:${compact(date)}`,
        ...(care.everyMonths
          ? [`RRULE:FREQ=MONTHLY;INTERVAL=${care.everyMonths};BYMONTHDAY=${days}`]
          : []),
        `SUMMARY:${escaped(care.name)}`,
        ...(description ? [`DESCRIPTION:${escaped(description)}`] : []),
        'TRANSP:TRANSPARENT',
        'END:VEVENT',
      ];
    });
  return (
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Stavonaut//Udrzba//CS',
      `X-WR-CALNAME:${escaped(name)}`,
      ...events,
      'END:VCALENDAR',
    ]
      .map(folded)
      .join('\r\n') + '\r\n'
  );
}

const reading = z.strictObject({
  id,
  date: day,
  value: z.number().nonnegative().max(1e9),
  /** Při výměně měřiče počáteční stav nového; `value` je konečný stav starého. */
  newStart: z.number().nonnegative().max(1e9).nullable(),
});
const meterData = z.strictObject({
  name: line.min(1),
  /** Výrobní nebo odběrné číslo. */
  number: line,
  unit: line.min(1),
  note: text,
  readings: z.array(reading).max(5000).refine(unique),
});
export const meterSchema = meterData.extend({ id });
export type Meter = z.infer<typeof meterSchema>;
const meterInput = meterData.extend({ id: id.optional() });
export type MeterInput = z.infer<typeof meterInput>;
const byDate = (rows: Meter['readings']) => [...rows].sort((a, b) => a.date.localeCompare(b.date));
const startOf = (r: Meter['readings'][number]) => r.newStart ?? r.value;

export const saveMeter = defineCommand<MeterInput>(
  'meter.save',
  (draft, input, ctx) => {
    const parsed = meterInput.safeParse(input);
    if (!parsed.success) throw new CommandError('Neplatný měřič');
    const v = parsed.data;
    const readings = byDate(v.readings);
    readings.forEach((r, i) => {
      const before = readings[i - 1];
      if (!before) return;
      if (before.date === r.date) throw new CommandError('Na jeden den patří jeden odečet');
      if (r.value < startOf(before))
        throw new CommandError(
          `Stav ke dni ${r.date} je nižší než předchozí. Při výměně měřiče zadejte u posledního odečtu starého počáteční stav nového.`,
        );
    });
    const list = (draft.meters ??= []);
    const index = v.id ? list.findIndex((x) => x.id === v.id) : -1;
    if (v.id && index < 0) throw new CommandError('Měřič nenalezen');
    const next: Meter = { ...v, readings, id: v.id ?? ctx.ids.next() };
    if (index >= 0) list[index] = next;
    else list.push(next);
  },
  meterInput,
);
export const removeMeter = defineCommand<{ id: Id }>(
  'meter.remove',
  (draft, { id: meterId }) => {
    if (!draft.meters?.some((x) => x.id === meterId)) throw new CommandError('Měřič nenalezen');
    draft.meters = draft.meters.filter((x) => x.id !== meterId);
  },
  z.strictObject({ id }),
);

export interface MeterUse {
  periods: { from: string; to: string; days: number; used: number; perDay: number }[];
  /** Spotřeba kalendářních let; období přes Nový rok se dělí podle dní. */
  years: { year: number; days: number; used: number }[];
}
export function meterUse(m: Pick<Meter, 'readings'>): MeterUse {
  const rows = byDate(m.readings);
  const years = new Map<number, { days: number; used: number }>();
  const periods = rows.slice(1).map((r, i) => {
    const before = rows[i]!;
    const start = Date.parse(before.date);
    const end = Date.parse(r.date);
    const days = Math.round((end - start) / 864e5);
    const used = r.value - startOf(before);
    for (let year = +before.date.slice(0, 4); year <= +r.date.slice(0, 4); year += 1) {
      const from = Math.max(start, Date.UTC(year, 0, 1));
      const part = Math.round((Math.min(end, Date.UTC(year + 1, 0, 1)) - from) / 864e5);
      if (!part) continue;
      const sum = years.get(year) ?? { days: 0, used: 0 };
      years.set(year, { days: sum.days + part, used: sum.used + (used * part) / days });
    }
    return { from: before.date, to: r.date, days, used, perDay: used / days };
  });
  return { periods, years: [...years].map(([year, x]) => ({ year, ...x })) };
}
