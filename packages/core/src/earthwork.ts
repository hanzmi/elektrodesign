import type { Draft } from 'immer';
import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';
import type { Project } from './model';

/**
 * Provedení spojů uzemnění. Druh spoje vychází z nakreslené sítě, svorku a ochranu určuje uživatel
 * podle projektu a údajů výrobce; aplikace je nenavrhuje.
 */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const text = z.string().trim().max(500);
const name = z.string().trim().max(120);
const day = z.iso.date();
const amount = z.number().positive().max(1_000_000);
const size = z.number().positive().max(10_000);
const axis = z.number().min(0).max(10_000);

/**
 * splice = podélný spoj, tee = odbočka na průběžném vodiči, cross = kříž, transition = přechod mezi
 * dvěma vodiči, rod = tyč nebo jímač, multi = víc vodičů bez průběžného.
 */
export const EARTH_JOINT_KINDS = ['splice', 'tee', 'cross', 'transition', 'rod', 'multi'] as const;
export type EarthJointKind = (typeof EARTH_JOINT_KINDS)[number];
export const EARTH_ENVIRONMENTS = ['concrete', 'soil', 'air'] as const;
export type EarthEnvironment = (typeof EARTH_ENVIRONMENTS)[number];

/**
 * Ovinutí páskou. Spotřeba jde po šroubovici: každá otočka postoupí o šířku bez překrytí.
 */
const wrap = z
  .strictObject({
    /** Obvod ovíjeného spoje; null = podklad ještě chybí a spotřeba není známá. */
    girthMm: size.nullable(),
    widthMm: size.nullable(),
    overlapMm: z.number().min(0).max(10_000).nullable(),
    layers: z.int().min(1).max(20).nullable(),
  })
  .refine(
    (v) => v.overlapMm === null || v.widthMm === null || v.overlapMm < v.widthMm,
    'Překrytí musí být menší než šířka pásky.',
  );
const protectionFields = {
  name: name.min(1),
  unit: z.enum(['ks', 'g', 'm']),
  /** Spotřeba na jeden spoj; null = nezadaná a nákup je neúplný. */
  perJoint: amount.nullable(),
  /** Kolik je v balení nebo roli. */
  packSize: amount.nullable(),
  /** Spotřeba na metr chráněné délky; použije se, když není zadaná spotřeba na spoj. */
  perM: amount.optional(),
  /** Spotřeba pásky z ovinutí; použije se, když chybí perJoint i perM. */
  wrap: wrap.optional(),
};
export const earthProtectionLayerSchema = z.strictObject(protectionFields);
export type EarthProtectionLayer = z.infer<typeof earthProtectionLayerSchema>;
export const earthDetailFields = {
  name: name.min(1),
  /** Pro které druhy spojů detail je. */
  kinds: z.array(z.enum(EARTH_JOINT_KINDS)).min(1),
  /** null = spoj bez svorky, například svařený podle projektu. */
  clamp: z
    .strictObject({
      name: name.min(1),
      code: name,
      /** Samostatných svorek na jeden spoj; svorka se dvěma šrouby je jedna. */
      count: z.int().min(1).max(100),
      packSize: z.int().min(1).max(10_000).nullable(),
      /** Délka těla po vodiči; bez hodnoty nejde ověřit, jestli se vejde. */
      lengthMm: size.optional(),
      /** Nejširší vodič, který svorka podle výrobce pojme. */
      maxWidthMm: size.optional(),
      /** Rozsah připojitelných profilů podle výrobce; bez hodnot se neověřuje. */
      profile: z
        .strictObject({
          stripMinMm: size.optional(),
          stripMaxMm: size.optional(),
          thickMinMm: size.optional(),
          thickMaxMm: size.optional(),
          wireMinMm: size.optional(),
          wireMaxMm: size.optional(),
        })
        .optional(),
      /** Šroubů na jedné svorce, jen pro montáž. */
      screws: z.int().min(1).max(20).optional(),
    })
    .nullable(),
  /** Ochrana hotového spoje proti korozi. */
  protection: z.discriminatedUnion('kind', [
    /** unset = zatím neurčeno, none = bez ochrany podle podkladu. */
    z.strictObject({ kind: z.literal('unset') }),
    z.strictObject({ kind: z.literal('none') }),
    z.strictObject({
      kind: z.literal('product'),
      ...protectionFields,
      /** Další vrstvy ve stejné ochraně, například tmel pod páskou nebo kryt. */
      layers: z.array(earthProtectionLayerSchema).max(10).optional(),
      /** O kolik ochrana přesahuje oba konce spoje. */
      overMm: z.number().min(0).max(10_000).optional(),
    }),
  ]),
  /** Souběh vodičů ve spoji. U podélného spoje přesah, u odbočky délka přiložení vývodu. */
  lapMm: z.number().min(0).max(10_000).nullable(),
  /** Osy svorek A, B… od začátku přesahu; null nebo chybějící = nezadaná poloha. */
  axesMm: z.array(axis.nullable()).max(100).optional(),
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
  /** Přesah jen u tohoto spoje. */
  lapMm: z.number().min(0).max(10_000).optional(),
  /** Část přesahu, kterou nese druhý vodič podélného spoje; záporná = končí před spojem. */
  otherMm: z.number().min(-10_000).max(10_000).optional(),
  /** Vlastní poloha svorky podle písmene; off = v nákresu zatím není osazená. */
  clamps: z
    .record(
      z.string().regex(/^[A-Z]{1,2}$/),
      z.strictObject({ axisMm: axis.nullable().optional(), off: z.literal(true).optional() }),
    )
    .optional(),
  /** Kontrola uživatelem: kdy, kdo a jaký byl tehdy stav spoje. */
  checked: z
    .strictObject({ on: day, by: name, state: z.record(z.string(), z.string().max(4000)) })
    .optional(),
});
export type EarthJointClamp = NonNullable<z.infer<typeof earthJointSchema>['clamps']>[string];
/** Písmeno svorky podle pořadí: A až Z, pak AA. */
export const clampMark = (i: number): string =>
  (i >= 26 ? clampMark(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

/** project = požadavek projektu, maker = podklad výrobce, norm = normový požadavek. */
export const EARTH_RULE_ORIGINS = ['project', 'maker', 'norm'] as const;
export type EarthRuleOrigin = (typeof EARTH_RULE_ORIGINS)[number];
/**
 * Druhy spojů, pro které se pravidla liší. welded = provedení beze svorky, například svařené,
 * test = zkušební svorka, bend = nepřerušený ohyb; na posledních dvou spoj ze svorek nevzniká.
 */
export const EARTH_RULE_JOINTS = [
  'splice',
  'teeStrip',
  'teeWire',
  'cross',
  'transition',
  'multi',
  'rod',
  'welded',
  'test',
  'bend',
] as const;
export type EarthRuleJoint = (typeof EARTH_RULE_JOINTS)[number];
/** change = vodič od spoje pokračuje do jiného prostředí. */
export const EARTH_RULE_PLACES = [...EARTH_ENVIRONMENTS, 'change'] as const;
export type EarthRulePlace = (typeof EARTH_RULE_PLACES)[number];
/** count = počet samostatných svorek, ostatní jsou nejmenší délky v mm. */
export const EARTH_RULE_PARAMS = ['count', 'lapMm', 'gapMm', 'edgeMm', 'protectMm'] as const;
export type EarthRuleParam = (typeof EARTH_RULE_PARAMS)[number];
/** must = závazné, should = doporučené, info = jen pro informaci. */
export const EARTH_RULE_LEVELS = ['must', 'should', 'info'] as const;
export const earthRuleFields = {
  name: name.min(1),
  origin: z.enum(EARTH_RULE_ORIGINS),
  joints: z.array(z.enum(EARTH_RULE_JOINTS)).min(1),
  /** Prázdné = bez omezení; u normového pravidla musí být vybrané. */
  places: z.array(z.enum(EARTH_RULE_PLACES)),
  /** true = jen ochrana před bleskem, false = jen ostatní uzemnění, null = obojí. */
  lps: z.boolean().nullable(),
  /** Prázdné = každý vodič. */
  materials: z.array(name.min(1)).max(50),
  /** Název nebo kód svorky; prázdné = každá. */
  clamp: name,
  /** Provedení s vlastním doloženým podkladem, na která se pravidlo nevztahuje. */
  except: z.array(id).max(200),
  param: z.enum(EARTH_RULE_PARAMS),
  /** null = hodnota není doložená a pravidlo se nepoužije. */
  value: z.number().min(0).max(10_000).nullable(),
  level: z.enum(EARTH_RULE_LEVELS),
  on: z.boolean(),
  source: z.strictObject({
    document: text,
    edition: text,
    changes: text,
    article: text,
    effective: day.or(z.literal('')),
    scope: text,
    author: name,
    verifiedOn: day.or(z.literal('')),
  }),
  note: text,
};
/** Požadavek na provedení spojů s původem. Aplikace žádnou hodnotu nedodává. */
export const earthRuleSchema = z.strictObject({ id, ...earthRuleFields });
export type EarthRule = z.infer<typeof earthRuleSchema>;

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
  /** Poloměr ohybu osy vodiče podle podkladu; null nebo bez hodnoty = délka lomené čáry. */
  bendRadiusMm: z.number().positive().max(10_000).nullable().optional(),
  bendSource: text.optional(),
  /** Volná délka od ohybu nebo odbočky ke spoji. */
  clearMm: z.number().min(0).max(100_000),
  kgPerM: z.number().positive().max(1000).nullable(),
  goal: z.enum(EARTH_CUT_GOALS),
};
/** Dodávané délky jednoho vodiče a pravidla jeho dělení. */
export const earthStockSchema = z.strictObject({ material: name.min(1), ...earthStockFields });
export type EarthStockItem = z.infer<typeof earthStockItemSchema>;
export type EarthStock = z.infer<typeof earthStockSchema>;
/**
 * met = hlavní přípojnice, down = svod, bonding = pospojování, test = zkušební místo,
 * device = technologické zařízení, spare = připravená rezerva s volným koncem.
 */
export const EARTH_LEAD_PURPOSES = ['met', 'down', 'bonding', 'test', 'device', 'spare'] as const;
export type EarthLeadPurpose = (typeof EARTH_LEAD_PURPOSES)[number];
/** sleeve = chránička, guard = návlek na souvislém vodiči, seal = těsnicí díl, label = štítek. */
export const EARTH_LEAD_ITEMS = ['sleeve', 'guard', 'seal', 'label'] as const;
export type EarthLeadItemKind = (typeof EARTH_LEAD_ITEMS)[number];
export const EARTH_FINISHES = ['bare', 'insulated'] as const;
export type EarthFinish = (typeof EARTH_FINISHES)[number];
export const earthLeadItemSchema = z.strictObject({
  id,
  kind: z.enum(EARTH_LEAD_ITEMS),
  name,
  code: name,
  /** Vzdálenost začátku od napojení na zemnič, po vodiči. */
  fromMm: z.number().min(0).max(1_000_000),
  /** Délka chráničky nebo návleku; u kusových dílů null. */
  lengthMm: z.number().positive().max(1_000_000).nullable(),
  count: z.int().min(1).max(1000),
});
export const earthLeadFields = {
  name: name.min(1),
  purpose: z.enum(EARTH_LEAD_PURPOSES),
  /** Uzel, kde vývod končí. Cesta k zemniči se bere z nakreslených úseků. */
  endNodeId: id,
  target: z.strictObject({ kind: z.enum(['device', 'unit']), id }).nullable(),
  /** Od čeho se udává výška konce: podlaha podlaží, nebo terén. */
  heightFrom: z.enum(['floor', 'ground']),
  /** Přídavky na zakončení a servisní délku. */
  startExtraMm: z.number().min(0).max(100_000),
  endExtraMm: z.number().min(0).max(100_000),
  /** Přídavky už jsou v nakreslené nebo zaměřené délce, znovu se nepřičtou. */
  extraIncluded: z.boolean(),
  /** Odizolování konce podle výrobce; délku nemění. */
  stripMm: z.number().min(0).max(10_000).nullable(),
  /** Holý nebo izolovaný vodič podle trasy; bez záznamu neurčeno. */
  finish: z.record(z.string(), z.enum(EARTH_FINISHES)),
  items: z.array(earthLeadItemSchema).max(50),
  note: text,
};
/** Vývod ze zemniče: popis nad skutečnou trasou, délky a materiál se nezapisují podruhé. */
export const earthLeadSchema = z.strictObject({ id, ...earthLeadFields });
export type EarthLeadItem = z.infer<typeof earthLeadItemSchema>;
export type EarthLead = z.infer<typeof earthLeadSchema>;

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
  leads: z.array(earthLeadSchema).max(1000),
  rules: z.array(earthRuleSchema).max(200),
});
export type EarthDetail = z.infer<typeof earthDetailSchema>;
export type EarthJointSetting = z.infer<typeof earthJointSchema>;
export type Earthwork = z.infer<typeof earthworkSchema>;

export const emptyEarthwork = (): Earthwork => ({
  details: [],
  defaults: {},
  joints: {},
  stock: [],
  noJoint: [],
  leads: [],
  rules: [],
});
const isEmpty = (v: Earthwork) =>
  !v.details.length &&
  !Object.keys(v.defaults).length &&
  !Object.keys(v.joints).length &&
  !v.stock.length &&
  !v.noJoint.length &&
  !v.leads.length &&
  !v.rules.length;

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
    const work = (d.earthwork ??= emptyEarthwork());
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
    for (const r of work.rules) r.except = r.except.filter((x) => x !== payload.id);
    if (isEmpty(work)) delete d.earthwork;
  },
  z.strictObject({ id }),
);

/** Výchozí detail pro druh spoje; null ho zruší. Výjimky u uzlů zůstanou. */
export const setEarthDefault = defineCommand<{ kind: EarthJointKind; detailId: Id | null }>(
  'earthing.setDefault',
  (d, { kind, detailId }) => {
    const work = (d.earthwork ??= emptyEarthwork());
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

/** Zapíše výjimku uzlu; prázdnou smaže. */
export function putEarthJoint(work: Draft<Earthwork>, nodeId: Id, next: EarthJointSetting) {
  const used =
    next.detailId ||
    next.split ||
    next.lapMm !== undefined ||
    Object.keys(next.clamps ?? {}).length ||
    next.checked;
  if (used) work.joints[nodeId] = next;
  else delete work.joints[nodeId];
}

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
    const work = (d.earthwork ??= emptyEarthwork());
    const old = work.joints[nodeId] ?? { detailId: null, split: false };
    const split = changes.split ?? old.split;
    // co uživatel rozdělí nebo zamkne, návrh nemění
    const auto = split && changes.split === undefined && !changes.lock ? old.auto : undefined;
    const detailId = changes.detailId === undefined ? old.detailId : changes.detailId;
    // rozměry a polohy patří k provedení, u jiného výrobku by neplatily
    const same = detailId === old.detailId && split === old.split;
    const next = {
      detailId,
      split,
      ...(auto && { auto }),
      ...(split && old.over && { over: old.over }),
      ...(same && old.lapMm !== undefined && { lapMm: old.lapMm }),
      ...(same && old.otherMm !== undefined && { otherMm: old.otherMm }),
      ...(same && old.clamps && { clamps: old.clamps }),
      ...(old.checked && { checked: old.checked }),
    };
    if (next.detailId && !work.details.some((x) => x.id === next.detailId))
      throw new CommandError('Detail spoje neexistuje.');
    putEarthJoint(work, nodeId, next);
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
    const work = (d.earthwork ??= emptyEarthwork());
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
    const work = (d.earthwork ??= emptyEarthwork());
    // smazané úseky v seznamu nezůstanou
    work.noJoint = work.noJoint.filter((x) => x !== edgeId && d.routeEdges[x]);
    if (on) work.noJoint.push(edgeId);
    if (isEmpty(work)) delete d.earthwork;
  },
  z.strictObject({ edgeId: id, on: z.boolean() }),
);

const leadItemInput = z.strictObject({
  ...earthLeadItemSchema.shape,
  id: id.optional(),
  code: name.optional(),
  fromMm: earthLeadItemSchema.shape.fromMm.optional(),
  lengthMm: earthLeadItemSchema.shape.lengthMm.optional(),
  count: earthLeadItemSchema.shape.count.optional(),
});
export const earthLeadInputFields = {
  ...z.strictObject(earthLeadFields).omit({ endNodeId: true, items: true }).partial().shape,
  items: z.array(leadItemInput).max(50).optional(),
};
type Loose<T> = { [K in keyof T]?: T[K] | undefined };
export type EarthLeadInput = Loose<Omit<EarthLead, 'id' | 'endNodeId' | 'items'>> & {
  items?: z.infer<typeof leadItemInput>[] | undefined;
};
export type SaveEarthLead = EarthLeadInput & {
  id?: Id | undefined;
  endNodeId?: Id | undefined;
};

/** Založí nebo změní vývod v rozpracovaném projektu; používá i příkaz, který vývod nakreslí. */
export function putEarthLead(
  d: Draft<Project>,
  nextId: () => Id,
  { id: leadId, endNodeId, items, ...changes }: SaveEarthLead,
) {
  const work = (d.earthwork ??= emptyEarthwork());
  const old = work.leads.find((x) => x.id === leadId);
  if (leadId && !old) throw new CommandError('Vývod neexistuje.');
  const end = endNodeId ?? old?.endNodeId;
  if (!end || (endNodeId && !d.routeNodes[endNodeId]))
    throw new CommandError('Vyberte konec vývodu.');
  if (work.leads.some((x) => x !== old && x.endNodeId === end))
    throw new CommandError('Na tomto konci už vývod je.');
  const numbers = work.leads.map((x) => Number(/^V(\d+)$/.exec(x.name)?.[1] ?? 0));
  const parsed = earthLeadSchema.safeParse({
    name: `V${String(Math.max(0, ...numbers) + 1).padStart(2, '0')}`,
    purpose: 'spare',
    target: null,
    heightFrom: 'floor',
    startExtraMm: 0,
    endExtraMm: 0,
    extraIncluded: false,
    stripMm: null,
    finish: {},
    items: [],
    note: '',
    ...old,
    ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
    ...(items && {
      items: items.map((x) => ({
        code: '',
        fromMm: 0,
        lengthMm: null,
        count: 1,
        ...x,
        id: x.id ?? nextId(),
      })),
    }),
    endNodeId: end,
    id: old?.id ?? nextId(),
  });
  if (!parsed.success) throw new CommandError('Zkontrolujte název, přídavky a díly vývodu.');
  const lead = parsed.data;
  if (work.leads.some((x) => x !== old && x.name === lead.name))
    throw new CommandError(`Vývod ${lead.name} už existuje.`);
  if (lead.items.some((x) => (x.kind === 'sleeve' || x.kind === 'guard') === (x.lengthMm === null)))
    throw new CommandError('Délku mají jen chránička a návlek.');
  if (old) work.leads = work.leads.map((x) => (x === old ? lead : x));
  else work.leads.push(lead);
}

/** Popíše stávající vedení jako vývod, nebo změní poslaná pole. Trasu ani materiál nepřidává. */
export const saveEarthLead = defineCommand<SaveEarthLead>(
  'earthing.saveLead',
  (d, x, ctx) => putEarthLead(d, () => ctx.ids.next(), x),
  z.strictObject({ id: id.optional(), endNodeId: id.optional(), ...earthLeadInputFields }),
);
/** Odebere jen popis vývodu; nakreslené vedení zůstane. */
export const removeEarthLead = defineCommand<{ id: Id }>(
  'earthing.removeLead',
  (d, payload) => {
    const work = d.earthwork;
    if (!work?.leads.some((x) => x.id === payload.id)) throw new CommandError('Vývod neexistuje.');
    work.leads = work.leads.filter((x) => x.id !== payload.id);
    if (isEmpty(work)) delete d.earthwork;
  },
  z.strictObject({ id }),
);

const ruleInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(earthRuleFields).omit({ source: true }).partial().shape,
  source: earthRuleFields.source.partial().optional(),
});
/** Založí požadavek na spoje, nebo změní poslaná pole. */
export const saveEarthRule = defineCommand<z.infer<typeof ruleInput>>(
  'earthing.saveRule',
  (d, { id: ruleId, source, ...changes }, ctx) => {
    const old = d.earthwork?.rules.find((x) => x.id === ruleId);
    if (ruleId && !old) throw new CommandError('Požadavek na spoje neexistuje.');
    const given = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
    const parsed = earthRuleSchema.safeParse({
      origin: 'project',
      places: [],
      lps: null,
      materials: [],
      clamp: '',
      except: [],
      param: 'count',
      value: null,
      level: 'must',
      on: true,
      note: '',
      ...old,
      ...given,
      source: {
        document: '',
        edition: '',
        changes: '',
        article: '',
        effective: '',
        scope: '',
        author: '',
        verifiedOn: '',
        ...old?.source,
        ...Object.fromEntries(Object.entries(source ?? {}).filter(([, v]) => v !== undefined)),
      },
      id: old?.id ?? ctx.ids.next(),
    });
    if (!parsed.success) throw new CommandError('Zkontrolujte název, druhy spojů a hodnotu.');
    const next = parsed.data;
    if (next.param === 'count' && next.value !== null && !Number.isInteger(next.value))
      throw new CommandError('Počet svorek je celé číslo.');
    const work = (d.earthwork ??= emptyEarthwork());
    if (next.except.some((x) => !work.details.some((v) => v.id === x)))
      throw new CommandError('Provedení v seznamu výjimek neexistuje.');
    if (old) work.rules = work.rules.map((x) => (x.id === old.id ? next : x));
    else work.rules.push(next);
  },
  ruleInput,
);
export const removeEarthRule = defineCommand<{ id: Id }>(
  'earthing.removeRule',
  (d, payload) => {
    const work = d.earthwork;
    if (!work?.rules.some((x) => x.id === payload.id))
      throw new CommandError('Požadavek na spoje neexistuje.');
    work.rules = work.rules.filter((x) => x.id !== payload.id);
    if (isEmpty(work)) delete d.earthwork;
  },
  z.strictObject({ id }),
);
