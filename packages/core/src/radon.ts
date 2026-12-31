import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';

/**
 * Odvětrání podloží: pole propustné vrstvy, podklady projektu a doklady. Potrubí samo je v
 * `pipework` s účelem radon. Způsob ochrany, odstupy ani údaje ventilátoru aplikace nenabízí,
 * zadává je uživatel podle projektu.
 */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const line = z.string().trim().max(300);
const text = z.string().trim().max(2000);
const day = z.iso.date();
const point = z.strictObject({
  x: z.number().min(-10_000_000).max(10_000_000),
  y: z.number().min(-10_000_000).max(10_000_000),
});

/** passive = bez ventilátoru, prepared = místo pro pozdější ventilátor, active = s ventilátorem. */
export const RADON_MODES = ['passive', 'prepared', 'active'] as const;
export type RadonMode = (typeof RADON_MODES)[number];
export const radonFieldSchema = z.strictObject({
  id,
  name: line.min(1),
  /** Místo uvnitř pole; hranice se počítá z vrstvy a pasů. */
  at: point,
  /** Proč pole nemusí mít vlastní sběrné místo; prázdné = má ho mít. */
  exempt: text,
  note: text,
});
export type RadonField = z.infer<typeof radonFieldSchema>;
/** Schválené propojení dvou polí, například otvorem v pasu. */
export const radonLinkSchema = z.strictObject({ id, a: id, b: id, reason: text.min(1) });
export type RadonLink = z.infer<typeof radonLinkSchema>;
/** Předěl, který v základech nakreslený není; pole rozdělí. */
export const radonDividerSchema = z.strictObject({ id, a: point, b: point, reason: text });
export type RadonDivider = z.infer<typeof radonDividerSchema>;

export const RADON_DISTANCES = ['aboveRoof', 'window', 'intake'] as const;
export type RadonDistanceKind = (typeof RADON_DISTANCES)[number];
/** Odstup vyústění, který projekt požaduje. */
export const radonDistanceSchema = z.strictObject({
  kind: z.enum(RADON_DISTANCES),
  minMm: z.number().positive().max(100_000),
  /** Odkud hodnota je, jaké vydání platí a na co se vztahuje. */
  source: line.min(1),
  edition: line,
  scope: line,
});
export type RadonDistance = z.infer<typeof radonDistanceSchema>;

export const radonFanSchema = z.strictObject({
  /** Díl ventilátoru, u přípravy díl, na jehož místo se později osadí. */
  partId: id.nullable(),
  /** Prvek v Elektru, který ventilátor napájí nebo jím je. */
  deviceId: id.nullable(),
  /** true = ventilátor kupuje Elektro, potrubí ho znovu neobjedná. */
  boughtInElectro: z.boolean(),
  airflowM3h: z.number().positive().max(100_000).nullable(),
  pressurePa: z.number().positive().max(100_000).nullable(),
  /** Odkud provozní údaje jsou, jak se k ventilátoru dostat a jak se pozná porucha. */
  source: line,
  service: line,
  monitoring: line,
});
export type RadonFan = z.infer<typeof radonFanSchema>;

export const RADON_RECORDS = ['inspection', 'photo', 'protocol', 'measurement'] as const;
export type RadonRecordKind = (typeof RADON_RECORDS)[number];
export const radonRecordFields = {
  kind: z.enum(RADON_RECORDS),
  /** Díl, kterého se doklad týká; null = celá soustava. */
  partId: id.nullable(),
  date: day,
  person: line,
  /** Naměřená hodnota s jednotkou; aplikace ji neposuzuje. */
  value: z.number().min(0).max(10_000_000).nullable(),
  unit: line,
  note: text,
  photos: z.array(z.string().regex(/^diary\/[a-f0-9-]{36}\.jpg$/)).max(50),
};
export const radonRecordSchema = z.strictObject({
  id,
  ...radonRecordFields,
  /** Otisk provedení, ke kterému doklad vznikl. */
  basis: z.string().max(64),
});
export type RadonRecord = z.infer<typeof radonRecordSchema>;

export const radonSettingFields = {
  /** null = projekt způsob ochrany ještě neurčil. */
  mode: z.enum(RADON_MODES).nullable(),
  /** Radonový průzkum, ze kterého návrh vychází. */
  survey: z.strictObject({ date: day.or(z.literal('')), author: line, source: line }),
  /** Projekt a použitelné vydání normy pro způsob ochrany. */
  design: line,
  /** Název propustné vrstvy pod deskou; null = nevybraná. */
  layer: line.min(1).nullable(),
  /** Jak se podle projektu řeší kondenzát v nejnižších místech. */
  condensate: text,
  fan: radonFanSchema,
};
export const radonSchema = z.strictObject({
  ...radonSettingFields,
  fields: z.array(radonFieldSchema).max(200),
  links: z.array(radonLinkSchema).max(500),
  dividers: z.array(radonDividerSchema).max(200),
  distances: z.array(radonDistanceSchema).max(3),
  records: z.array(radonRecordSchema).max(2000),
});
export type Radon = z.infer<typeof radonSchema>;
export const emptyRadon = (): Radon => ({
  mode: null,
  survey: { date: '', author: '', source: '' },
  design: '',
  layer: null,
  condensate: '',
  fan: {
    ...{ partId: null, deviceId: null, boughtInElectro: false, airflowM3h: null },
    ...{ pressurePa: null, source: '', service: '', monitoring: '' },
  },
  fields: [],
  links: [],
  dividers: [],
  distances: [],
  records: [],
});

export const definedOnly = <T extends object>(v: T) =>
  Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)) as Partial<T>;

const settingsInput = z.strictObject({
  ...z.strictObject(radonSettingFields).omit({ survey: true, fan: true }).partial().shape,
  survey: radonSettingFields.survey.partial().optional(),
  fan: radonFanSchema.partial().optional(),
  /** Nahradí celý seznam požadovaných odstupů. */
  distances: z.array(radonDistanceSchema).max(3).optional(),
});
/** Způsob ochrany, podklady, ventilátor a požadované odstupy; mění jen poslaná pole. */
export const saveRadon = defineCommand<z.infer<typeof settingsInput>>(
  'radon.save',
  (d, { survey, fan, ...rest }) => {
    const r = (d.radon ??= emptyRadon());
    Object.assign(r, definedOnly(rest));
    Object.assign(r.survey, definedOnly(survey ?? {}));
    Object.assign(r.fan, definedOnly(fan ?? {}));
    if (new Set(r.distances.map((x) => x.kind)).size !== r.distances.length)
      throw new CommandError('Každý odstup zadejte jen jednou.');
    const { partId, deviceId } = r.fan;
    if (
      fan?.partId &&
      !d.pipework?.runs.some((x) => x.use === 'radon' && x.parts.some((v) => v.id === partId))
    )
      throw new CommandError('Díl odvětrání neexistuje.');
    if (fan?.deviceId && !d.devices[fan.deviceId]) throw new CommandError('Prvek neexistuje.');
    if (r.fan.boughtInElectro && !deviceId)
      throw new CommandError('Vyberte prvek v Elektru, kterým se ventilátor kupuje.');
  },
  settingsInput,
);

const fieldInput = z.strictObject({
  id: id.optional(),
  ...radonFieldSchema.omit({ id: true }).partial().shape,
});
/** Potvrdí pole propustné vrstvy, nebo změní jeho údaje. */
export const saveRadonField = defineCommand<z.infer<typeof fieldInput>>(
  'radon.saveField',
  (d, { id: old, ...changes }, ctx) => {
    const r = (d.radon ??= emptyRadon());
    const before = r.fields.find((x) => x.id === old);
    if (old && !before) throw new CommandError('Pole neexistuje.');
    const parsed = radonFieldSchema.safeParse({
      name: `Pole ${r.fields.length + 1}`,
      exempt: '',
      note: '',
      ...before,
      ...definedOnly(changes),
      id: old ?? ctx.ids.next(),
    });
    if (!parsed.success) throw new CommandError('Zadejte název pole a místo uvnitř něj.');
    if (r.fields.some((x) => x !== before && x.name === parsed.data.name))
      throw new CommandError(`Pole ${parsed.data.name} už existuje.`);
    if (before) r.fields = r.fields.map((x) => (x === before ? parsed.data : x));
    else r.fields.push(parsed.data);
  },
  fieldInput,
);
export const removeRadonField = defineCommand<{ id: Id }>(
  'radon.removeField',
  (d, payload) => {
    const r = d.radon;
    if (!r?.fields.some((x) => x.id === payload.id)) throw new CommandError('Pole neexistuje.');
    r.fields = r.fields.filter((x) => x.id !== payload.id);
    r.links = r.links.filter((x) => x.a !== payload.id && x.b !== payload.id);
  },
  z.strictObject({ id }),
);

const linkInput = z.strictObject({
  a: id,
  b: id,
  /** null propojení zruší. */
  reason: text.min(1).nullable(),
});
/** Schválí propojení dvou polí s odůvodněním, nebo ho zruší. */
export const saveRadonLink = defineCommand<z.infer<typeof linkInput>>(
  'radon.saveLink',
  (d, { a, b, reason }, ctx) => {
    const r = d.radon;
    if (a === b || ![a, b].every((x) => r?.fields.some((f) => f.id === x)))
      throw new CommandError('Vyberte dvě různá pole.');
    const old = r!.links.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
    r!.links = r!.links.filter((x) => x !== old);
    if (reason) r!.links.push({ id: old?.id ?? ctx.ids.next(), a, b, reason });
  },
  linkInput,
);

const dividerInput = z.strictObject({ a: point, b: point, reason: text.optional() });
/** Rozdělí pole úsečkou tam, kde předěl v základech nakreslený není. */
export const addRadonDivider = defineCommand<z.infer<typeof dividerInput>>(
  'radon.addDivider',
  (d, { a, b, reason = '' }, ctx) => {
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1) throw new CommandError('Předěl má nulovou délku.');
    (d.radon ??= emptyRadon()).dividers.push({ id: ctx.ids.next(), a, b, reason });
  },
  dividerInput,
);
export const removeRadonDivider = defineCommand<{ id: Id }>(
  'radon.removeDivider',
  (d, payload) => {
    const r = d.radon;
    if (!r?.dividers.some((x) => x.id === payload.id)) throw new CommandError('Předěl neexistuje.');
    r.dividers = r.dividers.filter((x) => x.id !== payload.id);
  },
  z.strictObject({ id }),
);
export const removeRadonRecord = defineCommand<{ id: Id }>(
  'radon.removeRecord',
  (d, payload) => {
    const r = d.radon;
    if (!r?.records.some((x) => x.id === payload.id)) throw new CommandError('Doklad neexistuje.');
    r.records = r.records.filter((x) => x.id !== payload.id);
  },
  z.strictObject({ id }),
);
