import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';
import type { Project } from './model';

/** Stavební deník: karta stavby a denní zápisy. Pracovní evidence, ne zákonný elektronický deník. */

/** Osobní a finanční údaje stavby. MCP je vydá a změní jen se zvláštním souhlasem. */
export const PRIVATE_FIELDS = ['diary', 'invoices', 'site'] as const;
export const isPrivateField = (key: string) => (PRIVATE_FIELDS as readonly string[]).includes(key);
export const privateChanged = (a: Project, b: Project) =>
  PRIVATE_FIELDS.some((key) => a[key] !== b[key]);

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const key = z.string().min(1).max(64);
const line = z.string().trim().max(300);
const text = z.string().trim().max(4000);
const day = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const amount = z.number().nonnegative().max(1e9);

export const SITE_FIELDS = [
  'name',
  'address',
  'parcels',
  'cadastre',
  'permitNo',
  'permitDate',
  'permitBy',
] as const;
export type SiteField = (typeof SITE_FIELDS)[number];

const party = z.strictObject({
  id: key,
  role: line,
  name: line,
  /** Za co odpovídá. */
  duty: line,
  /** Oprávnění, např. číslo autorizace. */
  licence: line,
  contact: line,
});
const siteDoc = z.strictObject({ id: key, name: line.min(1), where: z.string().trim().max(1000) });
const cardSchema = z.strictObject({
  name: line,
  address: line,
  parcels: line,
  cadastre: line,
  permitNo: line,
  permitDate: day.or(z.literal('')),
  permitBy: line,
  parties: z.array(party).max(100),
  docs: z.array(siteDoc).max(200),
});
export type SiteCard = z.infer<typeof cardSchema>;
export type SiteParty = SiteCard['parties'][number];
const logSchema = z.strictObject({
  at: z.iso.datetime(),
  author: line,
  field: z.enum([...SITE_FIELDS, 'parties', 'docs']),
  before: z.string(),
  after: z.string(),
});
export type SiteChange = z.infer<typeof logSchema>;
export const siteSchema = cardSchema.extend({ log: z.array(logSchema) });
export type Site = z.infer<typeof siteSchema>;

export const emptySite = (): SiteCard => ({
  name: '',
  address: '',
  parcels: '',
  cadastre: '',
  permitNo: '',
  permitDate: '',
  permitBy: '',
  parties: [],
  docs: [],
});

const describe = (card: SiteCard, field: SiteChange['field']): string =>
  field === 'parties'
    ? card.parties
        .map((p) => [p.role, p.name, p.duty, p.licence, p.contact].filter(Boolean).join(', '))
        .join('; ')
    : field === 'docs'
      ? card.docs.map((d) => [d.name, d.where].filter(Boolean).join(': ')).join('; ')
      : card[field];

/** Uloží kartu stavby a sám zapíše, co se změnilo. */
export const saveSite = defineCommand<{ card: SiteCard; at: string; author: string }>(
  'site.save',
  (draft, { card, at, author }) => {
    const parsed = cardSchema.safeParse(card);
    if (!parsed.success || Number.isNaN(Date.parse(at)))
      throw new CommandError('Neplatná karta stavby');
    const next = parsed.data;
    for (const list of [next.parties, next.docs])
      if (new Set(list.map((x) => x.id)).size !== list.length)
        throw new CommandError('Neplatná karta stavby');
    const before = draft.site ?? emptySite();
    const log = draft.site?.log ?? [];
    const changes = ([...SITE_FIELDS, 'parties', 'docs'] as const).flatMap((field) => {
      const pair = { before: describe(before, field), after: describe(next, field) };
      return pair.before === pair.after ? [] : [{ at, author: author.trim(), field, ...pair }];
    });
    if (changes.length) draft.site = { ...next, log: [...log, ...changes] };
  },
  z.strictObject({ card: cardSchema, at: z.iso.datetime(), author: line }),
);

export const DIARY_EVENTS = [
  'safety',
  'interruption',
  'change',
  'inspection',
  'defect',
  'injury',
  'other',
] as const;
export const GOODS_KINDS = ['delivered', 'stored', 'used'] as const;

const person = z.strictObject({
  id: key,
  name: line,
  surname: line,
  firm: line,
  from: time.or(z.literal('')),
  to: time.or(z.literal('')),
  hours: z.number().min(0).max(24),
  /** Vlastní práce stavebníka, nebo placený řemeslník. */
  kind: z.enum(['own', 'paid']),
});
const job = z.strictObject({
  id: key,
  text: line.min(1),
  qty: amount.nullable(),
  unit: line,
  /** Časový postup, např. „10–12 h, příčka 2. NP“. */
  progress: line,
  roomId: id.nullable(),
});
const goods = z.strictObject({
  id: key,
  kind: z.enum(GOODS_KINDS),
  name: line.min(1),
  qty: amount.nullable(),
  unit: line,
  note: line,
});
const event = z.strictObject({
  id: key,
  kind: z.enum(DIARY_EVENTS),
  text: text.min(1),
});
const photo = z.string().regex(/^diary\/[a-f0-9-]{36}\.jpg$/);
/** Podrobnosti zápisu. Starší zápisy je nemají. */
const details = {
  draft: z.boolean().optional(),
  author: line.optional(),
  siteState: line.optional(),
  people: z.array(person).max(200).optional(),
  jobs: z.array(job).max(200).optional(),
  goods: z.array(goods).max(200).optional(),
  /** Výslovně den bez dodávek nebo mechanizace; prázdno znamená nevyplněno. */
  noGoods: z.boolean().optional(),
  machinery: line.optional(),
  noMachinery: z.boolean().optional(),
  dust: line.optional(),
  access: line.optional(),
  events: z.array(event).max(100).optional(),
};
export const diaryEntrySchema = z.object({
  id,
  date: day,
  work: z.string().trim().max(10000),
  crew: z.string().trim().max(300),
  weather: z.string().trim().max(120),
  photos: z.array(photo),
  invoiceIds: z.array(id),
  ...details,
});
export type DiaryEntry = z.infer<typeof diaryEntrySchema>;
export type DiaryInput = Omit<DiaryEntry, 'id'> & { id?: Id | undefined };
export type DiaryPerson = NonNullable<DiaryEntry['people']>[number];
export type DiaryJob = NonNullable<DiaryEntry['jobs']>[number];
export type DiaryGoods = NonNullable<DiaryEntry['goods']>[number];
export type DiaryEvent = NonNullable<DiaryEntry['events']>[number];

const inputSchema = diaryEntrySchema.extend({ id: id.optional() }).strict();

export const saveDiaryEntry = defineCommand<DiaryInput>(
  'project.saveDiaryEntry',
  (draft, data, ctx) => {
    const parsed = inputSchema.safeParse(data);
    if (!parsed.success) throw new CommandError('Neplatný zápis');
    const v = parsed.data;
    const old = draft.diary?.find((e) => e.id === v.id);
    // místnost smazaná po zápisu zůstane v zápisu, nový odkaz na ni ale nevznikne
    const kept = new Set(old?.jobs?.map((j) => j.roomId));
    const lists = [v.people, v.jobs, v.goods, v.events];
    if (
      (!v.draft && !v.work && !v.jobs?.length) ||
      v.invoiceIds.some((bill) => !draft.invoices?.some((i) => i.id === bill)) ||
      v.jobs?.some((j) => j.roomId && !draft.rooms[j.roomId] && !kept.has(j.roomId)) ||
      lists.some((l) => l && new Set(l.map((x) => x.id)).size !== l.length) ||
      (v.noGoods && v.goods?.length) ||
      (v.noMachinery && v.machinery)
    )
      throw new CommandError('Neplatný zápis');
    const entry: DiaryEntry = {
      ...v,
      id: v.id ?? ctx.ids.next(),
      invoiceIds: [...new Set(v.invoiceIds)],
      photos: [...new Set(v.photos)],
    };
    const items = (draft.diary ??= []);
    if (!v.id) items.push(entry);
    else {
      const index = items.findIndex((i) => i.id === v.id);
      if (index < 0) throw new CommandError('Zápis nenalezen');
      items[index] = entry;
    }
  },
  inputSchema,
);
export const deleteDiaryEntry = defineCommand<{ id: Id }>(
  'project.deleteDiaryEntry',
  (draft, { id }) => {
    if (draft.diary) draft.diary = draft.diary.filter((i) => i.id !== id);
  },
  z.strictObject({ id }),
);

/** Hodiny mezi dvěma časy; konec dřív než začátek znamená práci přes půlnoc. */
export function hoursBetween(from: string, to: string): number | null {
  if (!time.safeParse(from).success || !time.safeParse(to).success) return null;
  const min = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  return ((min(to) - min(from) + 1440) % 1440) / 60;
}

export function diaryHours(entries: readonly Pick<DiaryEntry, 'people' | 'draft'>[]) {
  const sum = { own: 0, paid: 0 };
  for (const e of entries) if (!e.draft) for (const p of e.people ?? []) sum[p.kind] += p.hours;
  return sum;
}

/** Poslední hotový zápis před daným dnem (nebo z téhož dne), ze kterého jde převzít údaje. */
export const previousEntry = (entries: readonly DiaryEntry[], date: string) =>
  entries
    .filter((e) => !e.draft && e.date <= date)
    .reduce<DiaryEntry | null>((best, e) => (best && best.date > e.date ? best : e), null);

/** Údaje, které se den ode dne opakují. Práce, počasí, dodávky ani události se nepřebírají. */
export function carryOver(
  e: DiaryEntry,
): Pick<DiaryEntry, 'crew' | 'people' | 'machinery' | 'noMachinery' | 'dust' | 'access'> {
  return {
    crew: e.crew,
    people: structuredClone(e.people ?? []),
    machinery: e.machinery ?? '',
    noMachinery: e.noMachinery ?? false,
    dust: e.dust ?? '',
    access: e.access ?? '',
  };
}

export const DIARY_CHECKS = [
  'author',
  'people',
  'hours',
  'weather',
  'siteState',
  'work',
  'goods',
  'machinery',
  'dust',
  'access',
] as const;
export type DiaryCheck = (typeof DIARY_CHECKS)[number];

/** Co v zápisu chybí. Upozorňuje, uložení nebrání a shodu s předpisem nedokládá. */
export function diaryMissing(e: DiaryInput): DiaryCheck[] {
  const ok: Record<DiaryCheck, boolean> = {
    author: !!e.author?.trim(),
    people: !!e.people?.length || !!e.crew.trim(),
    hours: (e.people ?? []).every((p) => p.hours > 0),
    weather: !!e.weather.trim(),
    siteState: !!e.siteState?.trim(),
    work: !!e.work.trim() || !!e.jobs?.length,
    goods: !!e.noGoods || !!e.goods?.length,
    machinery: !!e.noMachinery || !!e.machinery?.trim(),
    dust: !!e.dust?.trim(),
    access: !!e.access?.trim(),
  };
  return DIARY_CHECKS.filter((c) => !ok[c]);
}
