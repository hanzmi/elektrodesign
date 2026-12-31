import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';

/**
 * Provedení spojů uzemnění. Druh spoje vychází z nakreslené sítě, svorku a ochranu určuje uživatel
 * podle projektu a údajů výrobce; aplikace je nenavrhuje.
 */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const text = z.string().trim().max(500);
const name = z.string().trim().max(120);
const amount = z.number().positive().max(1_000_000);

/**
 * splice = podélný spoj, tee = odbočka na průběžném vodiči, cross = kříž, transition = přechod mezi
 * dvěma vodiči, rod = tyč nebo jímač, multi = víc vodičů bez průběžného.
 */
export const EARTH_JOINT_KINDS = ['splice', 'tee', 'cross', 'transition', 'rod', 'multi'] as const;
export type EarthJointKind = (typeof EARTH_JOINT_KINDS)[number];
export const EARTH_ENVIRONMENTS = ['concrete', 'soil', 'air'] as const;
export type EarthEnvironment = (typeof EARTH_ENVIRONMENTS)[number];

export const earthDetailFields = {
  name: name.min(1),
  /** Pro které druhy spojů detail je. */
  kinds: z.array(z.enum(EARTH_JOINT_KINDS)).min(1),
  /** null = spoj bez svorky, například svařený podle projektu. */
  clamp: z
    .strictObject({
      name: name.min(1),
      code: name,
      /** Kusů na jeden spoj. */
      count: z.int().min(1).max(100),
      packSize: z.int().min(1).max(10_000).nullable(),
    })
    .nullable(),
  /** Ochrana hotového spoje proti korozi. */
  protection: z.discriminatedUnion('kind', [
    /** unset = zatím neurčeno, none = bez ochrany podle podkladu. */
    z.strictObject({ kind: z.literal('unset') }),
    z.strictObject({ kind: z.literal('none') }),
    z.strictObject({
      kind: z.literal('product'),
      name: name.min(1),
      unit: z.enum(['ks', 'g', 'm']),
      /** Spotřeba na jeden spoj; null = nezadaná a nákup je neúplný. */
      perJoint: amount.nullable(),
      /** Kolik je v balení nebo roli. */
      packSize: amount.nullable(),
    }),
  ]),
  /** Přesah vodičů u podélného spoje. */
  lapMm: z.number().min(0).max(10_000).nullable(),
  /** Vodiče a prostředí, pro které výrobce detail uvádí; prázdné = neověřeno. */
  materials: z.array(name.min(1)).max(50),
  environments: z.array(z.enum(EARTH_ENVIRONMENTS)),
  source: text,
};
export const earthDetailSchema = z.strictObject({ id, ...earthDetailFields });
/** Výjimka u jednoho uzlu trasy. */
export const earthJointSchema = z.strictObject({
  /** Jiný detail než výchozí pro druh spoje. */
  detailId: id.nullable(),
  /** Průběžný vodič je tu rozdělený podélným spojem. */
  split: z.boolean(),
  /**
   * Místo určil návrh dělení a další návrh ho smí změnit; node = kvůli spoji vznikl i uzel,
   * place = spoj je v původním uzlu. Bez hodnoty je místo zamčené uživatelem.
   */
  auto: z.enum(['node', 'place']).optional(),
  /** Úsek, jehož díl nese přesah podélného spoje. */
  over: id.optional(),
});

/**
 * pack = celé balení nebo role, metre = dělení na míru do uvedené délky, rest = zbytek na skladě.
 */
export const EARTH_STOCK_KINDS = ['pack', 'metre', 'rest'] as const;
export const EARTH_CUT_GOALS = ['parts', 'buy', 'price'] as const;
export type EarthCutGoal = (typeof EARTH_CUT_GOALS)[number];
const mm = z.number().positive().max(1_000_000);
export const earthStockItemSchema = z.strictObject({
  id,
  name,
  kind: z.enum(EARTH_STOCK_KINDS),
  /** Délka kusu, u dělení na míru nejdelší dodávaná. */
  mm,
  /** Počet zbytků na skladě; u nákupu null = bez omezení. */
  count: z.int().min(0).max(1000).nullable(),
  /** Cena za kus, u dělení na míru za metr. */
  priceCzk: z.number().nonnegative().max(1e9).nullable(),
  on: z.boolean(),
});
export const earthStockFields = {
  items: z.array(earthStockItemSchema).max(100),
  /** Ztráta jedním řezem. */
  kerfMm: z.number().min(0).max(1000),
  /** Kratší zbytek je odpad; null = každý zbytek se eviduje. */
  minRestMm: z.number().min(0).max(1_000_000).nullable(),
  /** Nejkratší a nejdelší díl, se kterým se dá pracovat. */
  minPieceMm: z.number().min(0).max(1_000_000).nullable(),
  maxPieceMm: mm.nullable(),
  /** Větší ohyb se nahradí spojem; null = ohýbat jde vždy. */
  maxBendDeg: z.number().min(0).max(180).nullable(),
  /** Volná délka od ohybu nebo odbočky ke spoji. */
  clearMm: z.number().min(0).max(100_000),
  kgPerM: z.number().positive().max(1000).nullable(),
  goal: z.enum(EARTH_CUT_GOALS),
};
/** Dodávané délky jednoho vodiče a pravidla jeho dělení. */
export const earthStockSchema = z.strictObject({ material: name.min(1), ...earthStockFields });
export type EarthStockItem = z.infer<typeof earthStockItemSchema>;
export type EarthStock = z.infer<typeof earthStockSchema>;
export const earthworkSchema = z.strictObject({
  details: z.array(earthDetailSchema).max(200),
  /** Výchozí detail podle druhu spoje. */
  defaults: z.partialRecord(z.enum(EARTH_JOINT_KINDS), id),
  /** Výjimky podle uzlu trasy. */
  joints: z.record(z.string(), earthJointSchema),
  /** Dělení vodičů podle označení materiálu. */
  stock: z.array(earthStockSchema).max(100),
  /** Úseky tras, na kterých spoj být nesmí. */
  noJoint: z.array(id).max(10_000),
});
export type EarthDetail = z.infer<typeof earthDetailSchema>;
export type EarthJointSetting = z.infer<typeof earthJointSchema>;
export type Earthwork = z.infer<typeof earthworkSchema>;

const empty = (): Earthwork => ({ details: [], defaults: {}, joints: {}, stock: [], noJoint: [] });
const isEmpty = (v: Earthwork) =>
  !v.details.length &&
  !Object.keys(v.defaults).length &&
  !Object.keys(v.joints).length &&
  !v.stock.length &&
  !v.noJoint.length;

const detailInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(earthDetailFields).partial().shape,
  /** Rovnou nastaví detail jako výchozí pro své druhy spojů. */
  asDefault: z.boolean().optional(),
});
/** Založí detail spoje, nebo změní poslaná pole. */
export const saveEarthDetail = defineCommand<z.infer<typeof detailInput>>(
  'earthing.saveDetail',
  (d, { id: detailId, asDefault, ...changes }, ctx) => {
    const old = d.earthwork?.details.find((x) => x.id === detailId);
    if (detailId && !old) throw new CommandError('Detail spoje neexistuje.');
    const parsed = earthDetailSchema.safeParse({
      clamp: null,
      protection: { kind: 'unset' },
      lapMm: null,
      materials: [],
      environments: [],
      source: '',
      ...old,
      ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
      id: old?.id ?? ctx.ids.next(),
    });
    if (!parsed.success) throw new CommandError('Zkontrolujte název, svorku a ochranu spoje.');
    const next = parsed.data;
    const work = (d.earthwork ??= empty());
    if (old) work.details = work.details.map((x) => (x.id === old.id ? next : x));
    else work.details.push(next);
    if (asDefault) for (const k of next.kinds) work.defaults[k] = next.id;
    // detail, který už pro druh spoje není, nesmí zůstat výchozí
    for (const k of EARTH_JOINT_KINDS)
      if (work.defaults[k] === next.id && !next.kinds.includes(k)) delete work.defaults[k];
  },
  detailInput,
);

export const removeEarthDetail = defineCommand<{ id: Id }>(
  'earthing.removeDetail',
  (d, payload) => {
    const work = d.earthwork;
    if (!work?.details.some((x) => x.id === payload.id))
      throw new CommandError('Detail spoje neexistuje.');
    work.details = work.details.filter((x) => x.id !== payload.id);
    for (const k of EARTH_JOINT_KINDS) if (work.defaults[k] === payload.id) delete work.defaults[k];
    for (const [k, x] of Object.entries(work.joints)) {
      if (x.detailId !== payload.id) continue;
      if (x.split) x.detailId = null;
      else delete work.joints[k];
    }
    if (isEmpty(work)) delete d.earthwork;
  },
  z.strictObject({ id }),
);

/** Výchozí detail pro druh spoje; null ho zruší. Výjimky u uzlů zůstanou. */
export const setEarthDefault = defineCommand<{ kind: EarthJointKind; detailId: Id | null }>(
  'earthing.setDefault',
  (d, { kind, detailId }) => {
    const work = (d.earthwork ??= empty());
    if (detailId) {
      const detail = work.details.find((x) => x.id === detailId);
      if (!detail) throw new CommandError('Detail spoje neexistuje.');
      if (!detail.kinds.includes(kind))
        throw new CommandError('Detail pro tento druh spoje není určený.');
      work.defaults[kind] = detailId;
    } else delete work.defaults[kind];
    if (isEmpty(work)) delete d.earthwork;
  },
  z.strictObject({ kind: z.enum(EARTH_JOINT_KINDS), detailId: id.nullable() }),
);

/** Výjimka u uzlu: jiný detail, nebo rozdělení průběžného vodiče. Mění jen poslaná pole. */
export const setEarthJoint = defineCommand<{
  nodeId: Id;
  detailId?: Id | null | undefined;
  split?: boolean | undefined;
  /** true = místo spoje zamkne, další návrh dělení ho nezmění. */
  lock?: boolean | undefined;
}>(
  'earthing.setJoint',
  (d, { nodeId, ...changes }) => {
    if (!d.routeNodes[nodeId]) throw new CommandError(`Uzel trasy ${nodeId} neexistuje.`);
    const work = (d.earthwork ??= empty());
    const old = work.joints[nodeId] ?? { detailId: null, split: false };
    const split = changes.split ?? old.split;
    // co uživatel rozdělí nebo zamkne, návrh nemění
    const auto = split && changes.split === undefined && !changes.lock ? old.auto : undefined;
    const next = {
      detailId: changes.detailId === undefined ? old.detailId : changes.detailId,
      split,
      ...(auto && { auto }),
      ...(split && old.over && { over: old.over }),
    };
    if (next.detailId && !work.details.some((x) => x.id === next.detailId))
      throw new CommandError('Detail spoje neexistuje.');
    if (next.detailId || next.split) work.joints[nodeId] = next;
    else delete work.joints[nodeId];
    if (isEmpty(work)) delete d.earthwork;
  },
  z.strictObject({
    nodeId: id,
    detailId: id.nullable().optional(),
    split: z.boolean().optional(),
    lock: z.boolean().optional(),
  }),
);

/** Označení vodiče bez ohledu na velikost písmen, mezery a znak násobení. */
export const earthMaterialKey = (v: string) =>
  v.toLocaleLowerCase('cs').replaceAll(/\s+/g, '').replaceAll('x', '×');

const stockInput = z.strictObject({
  material: name.min(1),
  ...z.strictObject(earthStockFields).omit({ items: true }).partial().shape,
  items: z
    .array(earthStockItemSchema.partial({ id: true }))
    .max(100)
    .optional(),
});
/** Dodávané délky a pravidla dělení jednoho vodiče. Mění jen poslaná pole, items nahradí celý seznam. */
export const saveEarthStock = defineCommand<z.infer<typeof stockInput>>(
  'earthing.saveStock',
  (d, { material, items, ...changes }, ctx) => {
    const work = (d.earthwork ??= empty());
    const key = earthMaterialKey(material);
    const old = work.stock.find((x) => earthMaterialKey(x.material) === key);
    const parsed = earthStockSchema.safeParse({
      items: [],
      kerfMm: 0,
      minRestMm: null,
      minPieceMm: null,
      maxPieceMm: null,
      maxBendDeg: null,
      clearMm: 0,
      kgPerM: null,
      goal: 'parts',
      ...old,
      ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
      ...(items && { items: items.map((x) => ({ ...x, id: x.id ?? ctx.ids.next() })) }),
      material: old?.material ?? material,
    });
    if (!parsed.success) throw new CommandError('Zkontrolujte délky a pravidla dělení vodiče.');
    if (parsed.data.items.some((x) => x.kind === 'rest' && x.count === null))
      throw new CommandError('U zbytku na skladě zadejte počet kusů.');
    if (old) work.stock = work.stock.map((x) => (x === old ? parsed.data : x));
    else work.stock.push(parsed.data);
  },
  stockInput,
);

/** Zakáže nebo povolí podélný spoj na úseku trasy. */
export const setEarthNoJoint = defineCommand<{ edgeId: Id; on: boolean }>(
  'earthing.setNoJoint',
  (d, { edgeId, on }) => {
    if (d.routes[d.routeEdges[edgeId]?.routeId ?? ('' as Id)]?.discipline !== 'earthing')
      throw new CommandError('Úsek vedení uzemnění neexistuje.');
    const work = (d.earthwork ??= empty());
    // smazané úseky v seznamu nezůstanou
    work.noJoint = work.noJoint.filter((x) => x !== edgeId && d.routeEdges[x]);
    if (on) work.noJoint.push(edgeId);
    if (isEmpty(work)) delete d.earthwork;
  },
  z.strictObject({ edgeId: id, on: z.boolean() }),
);
