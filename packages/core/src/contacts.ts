import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';
import type { Project } from './model';
import { leafTasks } from './site-tasks';

/**
 * Adresář firem a lidí na stavbě. Doklady, úkoly a deník drží jméno tak, jak bylo zapsané;
 * kontakt se s nimi spojí podle něj. Přejmenování kontaktu proto doklady nemění.
 */
export const CONTACT_KINDS = ['company', 'person'] as const;

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const line = z.string().trim().max(300);
const data = z.strictObject({
  kind: z.enum(CONTACT_KINDS),
  name: line.min(1),
  /** Další podoby jména, pod kterými je kontakt v dokladech. */
  aliases: z.array(line.min(1)).max(50),
  /** S kým se ve firmě jedná. */
  person: line,
  /** Obor nebo role, např. střecha nebo stavební dozor. */
  trade: line,
  phone: line,
  email: line,
  address: line,
  /** IČO a DIČ. */
  companyNo: line,
  vatNo: line,
  licence: line,
  note: z.string().trim().max(4000),
});
export const contactSchema = data.extend({ id });
export type Contact = z.infer<typeof contactSchema>;
const contactInput = data.extend({ id: id.optional() });
export type ContactInput = z.infer<typeof contactInput>;

export const emptyContact = (): ContactInput => ({
  kind: 'company',
  name: '',
  aliases: [],
  person: '',
  trade: '',
  phone: '',
  email: '',
  address: '',
  companyNo: '',
  vatNo: '',
  licence: '',
  note: '',
});

/** Jméno pro porovnání: bez rozdílu velikosti písmen a mezer. */
const nameKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('cs');
const keysOf = (c: Pick<Contact, 'name' | 'aliases'>) => [c.name, ...c.aliases].map(nameKey);

export const MENTION_KINDS = [
  'bid',
  'contract',
  'invoice',
  'offer',
  'task',
  'inspection',
  'defect',
  'care',
  'party',
  'diary',
] as const;
export interface Mention {
  kind: (typeof MENTION_KINDS)[number];
  /** Záznam, ve kterém jméno je; u nabídky poptávka, u vady kontrola. */
  id: string;
  name: string;
  label: string;
  date: string;
  /** Nesplněný úkol nebo neodstraněná vada. */
  open: boolean;
}
/** Všechna místa projektu, kde je jméno firmy nebo člověka. */
export function mentions(p: Project): Mention[] {
  const out: Mention[] = [];
  const add = (
    kind: Mention['kind'],
    id: string,
    name: string | undefined,
    label: string,
    date = '',
    open = false,
  ) => {
    if (name?.trim()) out.push({ kind, id, name: name.trim(), label, date, open });
  };
  for (const x of p.tenders ?? [])
    for (const b of x.bids) add('bid', x.id, b.supplier, x.name, b.receivedOn || b.askedOn);
  for (const c of p.contracts ?? []) add('contract', c.id, c.supplier, c.name, c.signedOn);
  for (const i of p.invoices ?? []) add('invoice', i.id, i.supplier, i.number, i.date);
  for (const o of Object.values(p.offers)) add('offer', o.id, o.supplier, o.number, o.date);
  for (const s of p.siteStages ?? [])
    for (const x of leafTasks(s.tasks)) add('task', x.id, x.who, x.text, x.due, !x.done);
  for (const i of p.inspections ?? []) {
    add('inspection', i.id, i.responsible, i.name, i.date);
    for (const d of i.defects) add('defect', i.id, d.responsible, d.text, i.date, !d.fixedOn);
  }
  for (const x of p.defects ?? [])
    add('defect', x.id, x.responsible, x.name, x.foundOn, !x.fixedOn);
  for (const x of p.care ?? []) {
    const names = new Set([x.responsible, ...x.log.map((l) => l.who)].filter(Boolean));
    const last = x.log.reduce((max, l) => (l.date > max ? l.date : max), '');
    for (const name of names) add('care', x.id, name, x.name, last);
  }
  for (const x of p.site?.parties ?? []) add('party', x.id, x.name, x.role);
  for (const e of p.diary ?? []) {
    // jeden zápis se u firmy ukáže jednou, i když z ní bylo víc lidí
    const names = new Map(
      (e.people ?? [])
        .flatMap((x) => [x.firm, `${x.name} ${x.surname}`])
        .map((x) => [nameKey(x), x]),
    );
    for (const name of names.values()) add('diary', e.id, name, '', e.date);
  }
  return out;
}

export interface Directory {
  contacts: { contact: Contact; mentions: Mention[] }[];
  /** Jména z projektu, která v adresáři nejsou. */
  loose: { name: string; mentions: Mention[] }[];
}
/** Adresář s místy, kde se kontakt v projektu objevuje, od nejnovějšího. */
export function directory(p: Project): Directory {
  const byKey = new Map<string, Mention[]>();
  for (const m of mentions(p).sort((a, b) => b.date.localeCompare(a.date)))
    byKey.set(nameKey(m.name), [...(byKey.get(nameKey(m.name)) ?? []), m]);
  const contacts = (p.contacts ?? [])
    .map((contact) => ({
      contact,
      mentions: keysOf(contact)
        .flatMap((k) => byKey.get(k) ?? [])
        .sort((a, b) => b.date.localeCompare(a.date)),
    }))
    .sort((a, b) => a.contact.name.localeCompare(b.contact.name, 'cs'));
  const known = new Set((p.contacts ?? []).flatMap(keysOf));
  const loose = [...byKey]
    .filter(([k]) => !known.has(k))
    .map(([, list]) => ({ name: list[0]!.name, mentions: list }))
    .sort((a, b) => a.name.localeCompare(b.name, 'cs'));
  return { contacts, loose };
}
/** Kontakt, kterému patří zapsané jméno. */
export const contactOf = (p: Pick<Project, 'contacts'>, name: string) =>
  p.contacts?.find((c) => keysOf(c).includes(nameKey(name)));

/** Kontrolní číslice IČO (modulo 11); prázdné pole je v pořádku. */
export function validCompanyNo(text: string): boolean {
  const s = text.replace(/\s/g, '');
  if (!s) return true;
  if (!/^\d{8}$/.test(s)) return false;
  const sum = [...s.slice(0, 7)].reduce((n, c, i) => n + Number(c) * (8 - i), 0);
  return (11 - (sum % 11)) % 10 === Number(s[7]);
}

/** Založí nebo upraví kontakt. Dřívější jméno, pod kterým má v projektu záznamy, mu zůstane. */
export const saveContact = defineCommand<ContactInput>(
  'contact.save',
  (draft, input, ctx) => {
    const parsed = contactInput.safeParse(input);
    if (!parsed.success) throw new CommandError('Neplatný kontakt');
    const v = parsed.data;
    const list = (draft.contacts ??= []);
    const index = v.id ? list.findIndex((c) => c.id === v.id) : -1;
    if (v.id && index < 0) throw new CommandError('Kontakt nenalezen');
    const old = list[index];
    const kept =
      old && mentions(draft as Project).some((m) => nameKey(m.name) === nameKey(old.name))
        ? [old.name]
        : [];
    const aliases = [
      ...new Map([...v.aliases, ...kept].map((x) => [nameKey(x), x] as const)),
    ].flatMap(([k, x]) => (k === nameKey(v.name) ? [] : [x]));
    const next: Contact = { ...v, aliases, id: v.id ?? ctx.ids.next() };
    const taken = new Set(list.filter((c) => c.id !== v.id).flatMap(keysOf));
    if (keysOf(next).some((k) => taken.has(k)))
      throw new CommandError('Kontakt s tímto jménem už v adresáři je');
    if (old) list[index] = next;
    else list.push(next);
  },
  contactInput,
);
export const removeContact = defineCommand<{ id: Id }>(
  'contact.remove',
  (draft, { id: contactId }) => {
    if (!draft.contacts?.some((c) => c.id === contactId))
      throw new CommandError('Kontakt nenalezen');
    draft.contacts = draft.contacts.filter((c) => c.id !== contactId);
  },
  z.strictObject({ id }),
);
