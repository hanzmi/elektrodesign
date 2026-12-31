import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';

/**
 * Potrubí složené ze skutečných dílů: ležatá kanalizace a odvětrání podloží. Rozměry výrobků
 * zadává uživatel podle podkladů výrobce, aplikace je nenabízí ani nedoplňuje.
 */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const name = z.string().trim().max(120);
const text = z.string().trim().max(500);
const mm = z.number().positive().max(100_000);
const zero = z.number().min(0).max(100_000);
const coord = z.number().min(-10_000_000).max(10_000_000);

export const PIPE_USES = ['sewage', 'radon'] as const;
export type PipeUse = (typeof PIPE_USES)[number];
/** Rodiny dílů a kolik mají konců; null = konce zadá uživatel. */
export const PIPE_FAMILIES = {
  pipe: 2,
  elbow: 2,
  branch: 3,
  double: 4,
  reducer: 2,
  coupling: 2,
  sleeve: 2,
  access: 2,
  passage: 2,
  adapter: 2,
  cap: 1,
  chamber: null,
  other: null,
  /** Děrovaná sběrná trubka, odsávací místo, ventilátor a vyústění pro odvětrání podloží. */
  drain: 2,
  suction: 1,
  fan: 2,
  outlet: 1,
} as const satisfies Record<string, number | null>;
export type PipeFamily = keyof typeof PIPE_FAMILIES;
const families = Object.keys(PIPE_FAMILIES) as [PipeFamily, ...PipeFamily[]];
export const isPipeStick = (f: PipeFamily) => f === 'pipe' || f === 'drain';

/** Profil spoje: díly jdou spojit, jen když mají stejný. Jmenovitý rozměr sám nestačí. */
export const pipeProfileFields = {
  name: name.min(1),
  /** Jmenovitý rozměr je jen popis. */
  dn: name,
  odMm: mm.nullable(),
  wallMm: mm.nullable(),
  /** Vnější průměr hrdla, pro kreslení a kolize. */
  socketOdMm: mm.nullable(),
  /** Hloubka hrdla a předepsaná vůle, o kterou se trubka z dorazu povytáhne. */
  depthMm: mm.nullable(),
  gapMm: zero,
  source: text,
};
export const pipeProfileSchema = z.strictObject({ id, ...pipeProfileFields });
export type PipeProfile = z.infer<typeof pipeProfileSchema>;

export const pipeEndSchema = z.strictObject({
  joint: z.enum(['socket', 'spigot']),
  profileId: id,
  /** Hloubka hrdla, když se u výrobku liší od profilu. */
  depthMm: mm.nullable(),
  /** Hladký konec výrobce dovoluje zkrátit. */
  cut: z.boolean(),
  /** Poloha a směr ven z dílu; jen u rodin s vlastními konci. */
  at: z
    .strictObject({ x: coord, y: coord, z: coord, azimuthDeg: z.number(), riseDeg: z.number() })
    .nullable(),
});
export type PipeEndSpec = z.infer<typeof pipeEndSchema>;
const size = mm.nullable();
export const pipeDimsSchema = z.strictObject({
  /** Délka trubky, redukce, spojky nebo jiného přímého dílu. */
  lengthMm: size,
  /** total = celý kus včetně hrdla, laid = stavební délka, zasunutí už je odečtené. */
  lengthKind: z.enum(['total', 'laid']),
  angleDeg: z.number().positive().max(180).nullable(),
  /** Od průsečíku os k líci konce: 0 = hladký konec v ose, 1 = druhý konec v ose, 2 = odbočka. */
  z0Mm: size,
  z1Mm: size,
  z2Mm: size,
  radiusMm: size,
  /** Odsazení osy druhého konce u výstředné redukce; kladné nahoru. */
  offsetMm: z.number().min(-10_000).max(10_000),
});
export type PipeDims = z.infer<typeof pipeDimsSchema>;

export const pipeProductFields = {
  name: name.min(1),
  family: z.enum(families),
  uses: z.array(z.enum(PIPE_USES)).min(1),
  maker: name,
  code: name,
  material: name,
  /** Oblast použití a tuhost podle výrobce. */
  area: name,
  stiffness: name,
  /** Odkud rozměry jsou a z jakého vydání. */
  source: text,
  version: name,
  packSize: z.int().min(1).max(100_000).nullable(),
  /** included = těsnění je součástí výrobku, separate = kupuje se zvlášť. */
  seal: z.enum(['included', 'separate', 'none']).nullable(),
  dims: pipeDimsSchema,
  ends: z.array(pipeEndSchema).min(1).max(8),
};
export const pipeProductSchema = z.strictObject({ id, ...pipeProductFields });
export type PipeProduct = z.infer<typeof pipeProductSchema>;

/** Kam konec sestavy vede. place = zadané místo v souřadnicích podlaží, výška je osa. */
export const pipeTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('unit'), id }),
  z.strictObject({ kind: z.literal('node'), id }),
  z.strictObject({ kind: z.literal('end'), partId: id, end: z.int().min(0).max(7) }),
  z.strictObject({ kind: z.literal('place'), floorId: id, x: coord, y: coord, zMm: coord }),
]);
export type PipeTarget = z.infer<typeof pipeTargetSchema>;
/**
 * outlet = tudy voda odtéká (u odvětrání vyústění), inlet = přívod nebo sběrné místo, closed =
 * doložené zaslepení, reserve = připravené pro pozdější pokračování.
 */
export const PIPE_END_STATES = ['outlet', 'inlet', 'closed', 'reserve'] as const;
export type PipeEndState = (typeof PIPE_END_STATES)[number];
export const pipeEndMarkSchema = z.strictObject({
  end: z.int().min(0).max(7),
  state: z.enum(PIPE_END_STATES),
  target: pipeTargetSchema.nullable(),
  /** Profil spoje, který v cíli čeká; null = neuvedený. */
  profileId: id.nullable(),
});
export type PipeEndMark = z.infer<typeof pipeEndMarkSchema>;

export const pipePartSchema = z.strictObject({
  id,
  productId: id,
  /** Vlastní konec, kterým díl navazuje. */
  own: z.int().min(0).max(7),
  /** Konec předchozího dílu; null = první díl sestavy. */
  on: z.strictObject({ partId: id, end: z.int().min(0).max(7) }).nullable(),
  /** Natočení kolem osy spoje. */
  rollDeg: z.number().min(-360).max(360),
  /** O kolik je trubka na hladkém konci zkrácená. */
  trimMm: zero,
  /** Kus trubky bez hrdla této délky; null = celá trubka s hrdlem. */
  plainMm: mm.nullable(),
  /** Trubka v sestavě nebo zbytek na skladě, ze kterého je kus bez hrdla uříznutý. */
  from: z.strictObject({ kind: z.enum(['part', 'stock']), id }).nullable(),
  marks: z.array(pipeEndMarkSchema).max(8),
  origin: z.enum(['manual', 'auto']),
  locked: z.boolean(),
  note: text,
});
export type PipePart = z.infer<typeof pipePartSchema>;

export const pipeRunFields = {
  name: name.min(1),
  use: z.enum(PIPE_USES),
  floorId: id,
  /** Osa prvního spoje v souřadnicích podlaží, výška nad jeho podlahou. */
  start: z.strictObject({
    x: coord,
    y: coord,
    zMm: coord,
    /** Směr skládání od začátku a jeho stoupání. */
    azimuthDeg: z.number().min(-360).max(360),
    /** Stoupání ve směru skládání v %; null = svisle podle vertical. */
    risePct: z.number().min(-1000).max(1000).nullable(),
    vertical: z.enum(['up', 'down']).nullable(),
  }),
  /** outlet = skládá se od přípojky proti toku, inlet = od spotřebiče po toku. */
  from: z.enum(['outlet', 'inlet']),
  startTarget: pipeTargetSchema.nullable(),
  /** Co na začátku čeká; null = neuvedené, první spoj je orientační. */
  startEnd: z.strictObject({ joint: z.enum(['socket', 'spigot']), profileId: id }).nullable(),
  /** Místní nejmenší spád; null = podle nastavení projektu. */
  minSlopePct: z.number().positive().max(100).nullable(),
  /** Úseky nakreslené trasy, které sestava ve výkazu nahrazuje. */
  replaces: z.array(id).max(10_000),
  locked: z.boolean(),
  note: text,
};
export const pipeRunSchema = z.strictObject({
  id,
  ...pipeRunFields,
  parts: z.array(pipePartSchema).max(5000),
});
export type PipeRun = z.infer<typeof pipeRunSchema>;

/** Zbytek trubky bez hrdla na skladě. */
export const pipeStockSchema = z.strictObject({
  id,
  productId: id,
  lengthMm: mm,
  count: z.int().min(1).max(10_000),
  note: name,
});
export type PipeStock = z.infer<typeof pipeStockSchema>;
/** Potvrzený prostup dílu pasem nebo deskou; otvor ani pouzdro z něj samo nevzniká. */
export const pipePassageSchema = z.strictObject({
  id,
  partId: id,
  kind: z.enum(['strip', 'slab']),
  /** Typ pasu; u desky null. */
  stripId: id.nullable(),
  /** Pouzdro, utěsnění a jejich zdroj podle projektu. */
  solution: text,
  /** Systém utěsnění a návaznost na izolaci proti radonu nebo vodě podle projektu. */
  seal: text,
  barrier: text,
  done: z.boolean(),
});
export type PipePassage = z.infer<typeof pipePassageSchema>;
export const pipeCutFields = {
  /** Ztráta jedním řezem. */
  kerfMm: z.number().min(0).max(100),
  /** Nejkratší kus, který smí v trase zůstat; null = nezadáno. */
  minPieceMm: mm.nullable(),
  /** Kratší zbytek je odpad; null = každý se eviduje. */
  minRestMm: mm.nullable(),
  /** Zbytky bez hrdla smí návrh použít se spojkou. */
  reuse: z.boolean(),
};
export const pipeworkSchema = z.strictObject({
  profiles: z.array(pipeProfileSchema).max(200),
  products: z.array(pipeProductSchema).max(1000),
  runs: z.array(pipeRunSchema).max(200),
  stock: z.array(pipeStockSchema).max(500),
  passages: z.array(pipePassageSchema).max(2000),
  cut: z.strictObject(pipeCutFields),
});
export type Pipework = z.infer<typeof pipeworkSchema>;
export const emptyPipework = (): Pipework => ({
  profiles: [],
  products: [],
  runs: [],
  stock: [],
  passages: [],
  cut: { kerfMm: 0, minPieceMm: null, minRestMm: null, reuse: true },
});

const sent = <T extends object>(v: T) =>
  Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)) as Partial<T>;

const profileInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(pipeProfileFields).partial().shape,
});
/** Založí profil spoje, nebo změní poslaná pole. */
export const savePipeProfile = defineCommand<z.infer<typeof profileInput>>(
  'pipework.saveProfile',
  (d, { id: old, ...changes }, ctx) => {
    const work = (d.pipework ??= emptyPipework());
    const before = work.profiles.find((x) => x.id === old);
    if (old && !before) throw new CommandError('Profil spoje neexistuje.');
    const parsed = pipeProfileSchema.safeParse({
      dn: '',
      odMm: null,
      wallMm: null,
      socketOdMm: null,
      depthMm: null,
      gapMm: 0,
      source: '',
      ...before,
      ...sent(changes),
      id: old ?? ctx.ids.next(),
    });
    if (!parsed.success) throw new CommandError('Zkontrolujte název a rozměry profilu spoje.');
    const next = parsed.data;
    if (next.odMm && next.wallMm && next.wallMm * 2 >= next.odMm)
      throw new CommandError('Stěna trubky je silnější než její poloměr.');
    if (next.depthMm !== null && next.gapMm >= next.depthMm)
      throw new CommandError('Montážní vůle musí být menší než hloubka hrdla.');
    if (work.profiles.some((x) => x !== before && x.name === next.name))
      throw new CommandError(`Profil ${next.name} už existuje.`);
    if (before) work.profiles = work.profiles.map((x) => (x === before ? next : x));
    else work.profiles.push(next);
  },
  profileInput,
);

const inUse = (work: Pipework, profileId: Id) =>
  work.products.some((x) => x.ends.some((e) => e.profileId === profileId)) ||
  work.runs.some(
    (r) =>
      r.startEnd?.profileId === profileId ||
      r.parts.some((x) => x.marks.some((m) => m.profileId === profileId)),
  );
export const removePipeProfile = defineCommand<{ id: Id }>(
  'pipework.removeProfile',
  (d, payload) => {
    const work = d.pipework;
    if (!work?.profiles.some((x) => x.id === payload.id))
      throw new CommandError('Profil spoje neexistuje.');
    if (inUse(work, payload.id)) throw new CommandError('Profil používá výrobek nebo sestava.');
    work.profiles = work.profiles.filter((x) => x.id !== payload.id);
  },
  z.strictObject({ id }),
);

const endInput = z.strictObject({
  ...pipeEndSchema.shape,
  depthMm: pipeEndSchema.shape.depthMm.optional(),
  cut: z.boolean().optional(),
  at: pipeEndSchema.shape.at.optional(),
});
const productInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(pipeProductFields).omit({ dims: true, ends: true }).partial().shape,
  dims: pipeDimsSchema.partial().optional(),
  ends: z.array(endInput).min(1).max(8).optional(),
});
export type PipeProductInput = z.infer<typeof productInput>;
/** Výrobek s doplněnými výchozími hodnotami; používá ho příkaz i náhled dopadu změny. */
export function pipeProductFrom(
  work: Pipework,
  { id: old, dims, ends, ...changes }: PipeProductInput,
  nextId: () => Id,
): PipeProduct {
  const before = work.products.find((x) => x.id === old);
  if (old && !before) throw new CommandError('Výrobek neexistuje.');
  const parsed = pipeProductSchema.safeParse({
    uses: ['sewage'],
    maker: '',
    code: '',
    material: '',
    area: '',
    stiffness: '',
    source: '',
    version: '',
    packSize: null,
    seal: null,
    ...before,
    ...sent(changes),
    dims: {
      lengthMm: null,
      lengthKind: 'total',
      angleDeg: null,
      z0Mm: null,
      z1Mm: null,
      z2Mm: null,
      radiusMm: null,
      offsetMm: 0,
      ...before?.dims,
      ...sent(dims ?? {}),
    },
    ends: (ends ?? before?.ends ?? []).map((e) => ({
      ...e,
      depthMm: e.depthMm ?? null,
      cut: e.cut ?? false,
      at: e.at ?? null,
    })),
    id: old ?? nextId(),
  });
  if (!parsed.success) throw new CommandError('Zkontrolujte název, rozměry a konce výrobku.');
  const next = parsed.data;
  const count = PIPE_FAMILIES[next.family];
  if (count !== null && next.ends.length !== count)
    throw new CommandError(`Tento druh dílu má mít ${count} konce, zadáno ${next.ends.length}.`);
  if (count === null && next.ends.some((e) => !e.at))
    throw new CommandError('U vlastního dílu zadejte polohu a směr každého konce.');
  if (next.ends.some((e) => !work.profiles.some((x) => x.id === e.profileId)))
    throw new CommandError('Profil spoje neexistuje.');
  if (next.ends.some((e) => e.cut && (e.joint === 'socket' || !isPipeStick(next.family))))
    throw new CommandError('Zkracovat jde jen hladký konec trubky, tvarovku ne.');
  return next;
}
/** Založí výrobek, nebo změní poslaná pole; ends nahradí všechny konce. */
export const savePipeProduct = defineCommand<PipeProductInput>(
  'pipework.saveProduct',
  (d, input, ctx) => {
    const work = (d.pipework ??= emptyPipework());
    const next = pipeProductFrom(work, input, () => ctx.ids.next());
    const before = work.products.find((x) => x.id === next.id);
    const used = work.runs.some((r) => r.parts.some((x) => x.productId === next.id));
    if (
      before &&
      used &&
      (before.ends.length !== next.ends.length || before.family !== next.family)
    )
      throw new CommandError('Výrobek už je v sestavě. Jiný druh dílu založte jako nový výrobek.');
    if (before) work.products = work.products.map((x) => (x === before ? next : x));
    else work.products.push(next);
  },
  productInput,
);
export const removePipeProduct = defineCommand<{ id: Id }>(
  'pipework.removeProduct',
  (d, payload) => {
    const work = d.pipework;
    if (!work?.products.some((x) => x.id === payload.id))
      throw new CommandError('Výrobek neexistuje.');
    if (
      work.runs.some((r) => r.parts.some((x) => x.productId === payload.id)) ||
      work.stock.some((x) => x.productId === payload.id)
    )
      throw new CommandError('Výrobek je v sestavě nebo na skladě. Nejdřív ho tam vyměňte.');
    work.products = work.products.filter((x) => x.id !== payload.id);
  },
  z.strictObject({ id }),
);

const rulesInput = z.strictObject({
  ...z.strictObject(pipeCutFields).partial().shape,
  /** Nahradí celý seznam zbytků na skladě. */
  stock: z
    .array(pipeStockSchema.partial({ id: true, note: true }))
    .max(500)
    .optional(),
});
/** Pravidla řezání a zbytky na skladě. */
export const savePipeRules = defineCommand<z.infer<typeof rulesInput>>(
  'pipework.saveRules',
  (d, { stock, ...changes }, ctx) => {
    const work = (d.pipework ??= emptyPipework());
    Object.assign(work.cut, sent(changes));
    if (!stock) return;
    for (const x of stock) {
      const product = work.products.find((v) => v.id === x.productId);
      if (!product || !isPipeStick(product.family))
        throw new CommandError('Zbytek na skladě musí být kus trubky.');
    }
    const next = stock.map((x) => ({ ...x, id: x.id ?? ctx.ids.next(), note: x.note ?? '' }));
    const gone = work.runs.some((r) =>
      r.parts.some((x) => x.from?.kind === 'stock' && !next.some((s) => s.id === x.from!.id)),
    );
    if (gone) throw new CommandError('Zbytek je použitý v sestavě, ze skladu ho nejde odebrat.');
    work.stock = next;
  },
  rulesInput,
);
