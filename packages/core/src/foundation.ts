import { type Draft, current, isDraft } from 'immer';
import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import {
  type FormBlockWall,
  blockPlaceSchema,
  blockTypeFields,
  blockTypeSchema,
  blockWallFields,
  blockWallSchema,
} from './foundation-blocks';
import {
  type MeshLayer,
  meshPieceSchema,
  meshLayerFields,
  meshLayerSchema,
  meshSheetFields,
  meshSheetSchema,
} from './foundation-mesh';
import {
  type BarGroup,
  barGroupFields,
  barGroupSchema,
  barTypeFields,
  barTypeSchema,
} from './foundation-rebar';
import { type Id, isId } from './ids';
import type { Project } from './model';

/**
 * Základy: pasy pod stěnami, deska a vrstvy pod ní. Rozměry a materiály zadává uživatel z projektu
 * statika, nic se nepředvyplňuje. Výšky jsou v mm nad ±0.
 */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const name = z.string().trim().max(120);
const mm = z.number().positive().max(10_000);
const level = z.number().min(-50_000).max(50_000);

export const foundationBlocksSchema = z.strictObject({
  name: name.min(1),
  lengthMm: mm,
  heightMm: mm,
  /** Beton na jednu tvarovku, m³; null = nezadaný a beton výplně se nepočítá. */
  concreteM3: z.number().positive().max(10).nullable(),
});
/** Které svislé plochy pasu se bední; `false` = beton leží u zeminy. Strany ve směru osy. */
export const foundationFormworkSchema = z.strictObject({
  left: z.boolean(),
  right: z.boolean(),
  start: z.boolean(),
  end: z.boolean(),
});
const point = z.strictObject({ x: z.number().finite(), y: z.number().finite() });
const axis = z.strictObject({ floorId: id, a: point, b: point });
const shift = z.number().min(-10_000).max(10_000);
/** Pořadí betonáže; null = společně s ostatními. */
const stage = z.int().min(1).max(99).nullable();
const segmentFields = {
  /** Stěna, na které úsek leží; null = vlastní osa. */
  wallId: id.nullable(),
  axis: axis.nullable(),
  /** Část osy stěny od jejího začátku; toMm null = do konce stěny. */
  fromMm: z.number().min(0),
  toMm: z.number().min(0).nullable(),
  /** Posun pasu od osy; kladný = vpravo při pohledu od začátku ke konci. */
  offsetMm: shift,
  /** Přesah přes konec osy; záporný = zkrácení. */
  startExtMm: shift,
  endExtMm: shift,
  /** Odchylky od typu pasu; null = podle typu. */
  widthMm: mm.nullable(),
  heightMm: mm.nullable(),
  topMm: level.nullable(),
  formwork: foundationFormworkSchema.nullable(),
  stage,
};
export const foundationSegmentSchema = z
  .strictObject({ id, ...segmentFields })
  .refine((s) => !s.wallId !== !s.axis, 'Úsek leží na stěně, nebo má vlastní osu.')
  .refine((s) => s.toMm === null || s.toMm > s.fromMm, 'Úsek má nulovou délku.')
  .refine((s) => !s.axis || span(s.axis) >= 1, 'Úsek má nulovou délku.');
const stripFields = {
  name: name.min(1),
  /** Stěny, pod kterými je pas v celé délce a přesně podle typu. */
  wallIds: z.array(id).max(2000),
  widthMm: mm,
  heightMm: mm,
  /** Horní hrana; null = přímo pod deskou. */
  topMm: level.nullable(),
  /** Označení betonu; prázdné = bez označení. */
  concrete: name,
  /** Ztracené bednění místo celého betonového pasu. */
  blocks: foundationBlocksSchema.nullable(),
  /** Výztuž na metr pasu, kg; null = nezadaná. */
  rebarKgPerM: z.number().positive().max(1000).nullable(),
  /** null = bednění se nepočítá. */
  formwork: foundationFormworkSchema.nullable(),
  stage,
};
export const foundationStripSchema = z.strictObject({
  id,
  ...stripFields,
  /** Části stěn, odchylky od typu a pasy s vlastní osou. */
  segments: z.array(foundationSegmentSchema).max(2000),
});
export const foundationSlabSchema = z.strictObject({
  thicknessMm: mm,
  /** Přesah přes vnější líc stěn; záporný = deska končí uvnitř. */
  overhangMm: z.number().min(-2000).max(5000),
  concrete: name,
  /** Označení sítě; prázdné = deska bez sítě. */
  mesh: name,
  meshLayers: z.int().min(1).max(4),
  /** Jiný přesah na straně obrysu, která leží u této stěny. */
  overhangs: z
    .array(z.strictObject({ wallId: id, overhangMm: z.number().min(-2000).max(5000) }))
    .max(500)
    .optional(),
});
/** Tvar v souřadnicích nejnižšího podlaží; x a y je střed. */
export const foundationShapeSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('rect'),
    x: z.number().finite(),
    y: z.number().finite(),
    widthMm: z.number().positive().max(100_000),
    lengthMm: z.number().positive().max(100_000),
    rotationDeg: z.number().min(-360).max(360),
  }),
  z.strictObject({
    kind: z.literal('circle'),
    x: z.number().finite(),
    y: z.number().finite(),
    diameterMm: mm,
  }),
  z.strictObject({ kind: z.literal('polygon'), points: z.array(point).min(3).max(500) }),
]);
export const FOUNDATION_FEATURE_KINDS = ['opening', 'pocket', 'thickening', 'raise'] as const;
const featureFields = {
  /** opening = otvor skrz, pocket = kapsa shora, thickening = zesílení dolů, raise = zvýšení. */
  kind: z.enum(FOUNDATION_FEATURE_KINDS),
  name,
  shape: foundationShapeSchema,
  /** Hloubka kapsy, nebo o kolik je deska silnější; u otvoru null. */
  depthMm: mm.nullable(),
  /** Vynechat v místě otvoru i vrstvy pod deskou a síť; null = zatím neurčeno. */
  cutsLayers: z.boolean().nullable(),
  cutsMesh: z.boolean().nullable(),
  /** Ruční detail výztuže kolem prostupu, kterým síť prochází. */
  meshDetail: z.string().trim().max(500).optional(),
};
export const foundationFeatureSchema = z
  .strictObject({ id, ...featureFields })
  .refine((v) => (v.kind === 'opening') === (v.depthMm === null), 'Chybí hloubka.');
/** Obrys desky a vrstev: podle pasů, nebo vlastní mnohoúhelníky v nejnižším podlaží. */
export const foundationOutlineSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('strips') }),
  z.strictObject({
    kind: z.literal('own'),
    polygons: z.array(z.array(point).min(3).max(500)).min(1).max(50),
  }),
]);
const pct = z.number().min(0).max(1000);
const positive = z.number().positive().max(100_000);
/** Přepočet zhutněné vrstvy na dovoz podle údajů dodavatele. */
export const FOUNDATION_SUPPLY_BASES = ['factor', 'settlement', 'surcharge', 'direct'] as const;
export const foundationSupplySchema = z
  .strictObject({
    /**
     * factor = sypaný objem / zhutněný objem, settlement = sednutí v % ze sypaného objemu,
     * surcharge = přirážka v % ke zhutněnému objemu, direct = t na zhutněný m³.
     */
    basis: z.enum(FOUNDATION_SUPPLY_BASES),
    /** null = dodavatel údaj zatím nedal, přepočet se nepočítá. */
    value: z.number().min(0).max(1000).nullable(),
    /** Hmotnost sypaného materiálu, t/m³. */
    densityTm3: z.number().positive().max(20).nullable(),
    /** Odkud údaj je a pro jaký stav a vlhkost platí. */
    note: z.string().trim().max(500),
    reservePct: pct,
    /** Na kolik tun dodavatel zaokrouhluje nahoru. */
    stepT: positive.nullable(),
    /** Na kolik sypaných m³ zaokrouhluje, když prodává na objem. */
    stepM3: positive.nullable().optional(),
    truckM3: positive.nullable(),
    truckT: positive.nullable(),
  })
  .refine(
    (v) => v.basis !== 'settlement' || (v.value ?? 0) < 100,
    'Sednutí musí být menší než 100 %.',
  )
  .refine(
    (v) => !['factor', 'direct'].includes(v.basis) || v.value !== 0,
    'Přepočet musí být větší než nula.',
  )
  .refine((v) => !v.stepT || !v.stepM3, 'Zaokrouhluje se buď na tuny, nebo na m³.');
/** Místo s jinou tloušťkou vrstvy; 0 = vrstva se tam nedává. */
export const foundationZoneSchema = z.strictObject({
  name,
  shape: foundationShapeSchema,
  thicknessMm: z.number().min(0).max(10_000),
});
export const foundationLayerSchema = z.strictObject({
  name: name.min(1),
  thicknessMm: mm,
  /** Vlastní přesah vrstvy; chybí = jako deska. */
  overhangMm: z.number().min(-2000).max(5000).optional(),
  supply: foundationSupplySchema.optional(),
  /** Jen tato místa uvnitř obrysu, například garáž; chybí = celá plocha. */
  area: z.array(foundationShapeSchema).min(1).max(50).optional(),
  /** Místa s jinou tloušťkou; při překryvu platí poslední. */
  zones: z.array(foundationZoneSchema).max(100).optional(),
});
const widen = z.number().min(0).max(10_000);
/** Jak se kope: pracovní prostor, místní výšky terénu a vlastní jámy. */
export const foundationDigSchema = z.strictObject({
  /** Rozšíření rýhy za líc pasu, ve směru osy vlevo a vpravo. */
  leftMm: widen,
  rightMm: widen,
  /** Rozšíření kolem desky a vrstev pod ní. */
  slabMm: widen,
  /** Stěny se mají svahovat; tvar svahu se nepočítá, výkop je proto neúplný. */
  sloped: z.boolean(),
  /** Místa s jinou úrovní terénu; při překryvu platí poslední. */
  grounds: z.array(z.strictObject({ name, shape: foundationShapeSchema, levelMm: level })).max(100),
  /** Vlastní jámy až po dno. */
  pits: z.array(z.strictObject({ name, shape: foundationShapeSchema, bottomMm: level })).max(100),
});
/** Poslední tvar smazané stěny, na kterou odkazuje pas. */
export const foundationLostWallSchema = z.strictObject({ wallId: id, ...axis.shape });
const orderFields = {
  name: name.min(1),
  /** Části betonáže: `strip:<id>:<etapa>` nebo `slab`. */
  parts: z.array(z.string().max(300)).max(500),
  date: z.string().max(10),
  reservePct: pct,
  /** Pevné navýšení, například na čerpání, m³. */
  extraM3: z.number().min(0).max(100_000),
  /** Na kolik m³ betonárna zaokrouhluje nahoru. */
  stepM3: positive.nullable(),
  truckM3: positive.nullable(),
  /** Ručně opravené množství k objednání; výkaz se tím nemění. */
  overrideM3: positive.nullable(),
  reason: z.string().trim().max(500),
};
export const foundationOrderSchema = z
  .strictObject({ id, ...orderFields })
  .refine((v) => v.overrideM3 === null || !!v.reason, 'Chybí důvod opravy.');
export const foundationSchema = z.strictObject({
  strips: z.array(foundationStripSchema).max(500),
  slab: foundationSlabSchema.nullable(),
  /** Vrstvy pod deskou shora dolů. */
  layers: z.array(foundationLayerSchema).max(20),
  /** Úroveň, ze které se kope; null = výkop se nepočítá. */
  groundMm: level.nullable(),
  /** Obvodové a nosné stěny, které uživatel vědomě nechal bez pasu. */
  skippedWallIds: z.array(id).max(2000),
  /** null = vnější obvod stěn nejnižšího podlaží. */
  outline: foundationOutlineSchema.nullable(),
  /** Otvory, kapsy, zesílení a zvýšené části desky. */
  features: z.array(foundationFeatureSchema).max(500),
  /** Objednávky betonu po betonážích. */
  orders: z.array(foundationOrderSchema).max(200),
  /** Typy tabulí sítě a vrstvy výztuže; bez vrstev platí označení a počet u desky. */
  sheets: z.array(meshSheetSchema).max(100),
  meshes: z.array(meshLayerSchema).max(20),
  /** Typy tvárnic ztraceného bednění a běhy postavené z nich. */
  blockTypes: z.array(blockTypeSchema).max(100),
  blockWalls: z.array(blockWallSchema).max(2000),
  /** Oceli a položky výztuže po prutech; má-li pas položku, jeho odhad kg/m se nepočítá. */
  barTypes: z.array(barTypeSchema).max(100),
  bars: z.array(barGroupSchema).max(1000),
  /** Chybí = svislé stěny výkopu přesně po líci konstrukcí. */
  dig: foundationDigSchema.optional(),
  lostWalls: z.array(foundationLostWallSchema).max(2000).optional(),
});
export type FoundationDig = z.infer<typeof foundationDigSchema>;
export type FoundationZone = z.infer<typeof foundationZoneSchema>;
export type FoundationFormwork = z.infer<typeof foundationFormworkSchema>;
export type FoundationSegment = z.infer<typeof foundationSegmentSchema>;
export type FoundationBlocks = z.infer<typeof foundationBlocksSchema>;
export type FoundationStrip = z.infer<typeof foundationStripSchema>;
export type FoundationSlab = z.infer<typeof foundationSlabSchema>;
export type FoundationShape = z.infer<typeof foundationShapeSchema>;
export type FoundationFeature = z.infer<typeof foundationFeatureSchema>;
export type FoundationFeatureKind = FoundationFeature['kind'];
export type FoundationOutline = z.infer<typeof foundationOutlineSchema>;
export type FoundationSupply = z.infer<typeof foundationSupplySchema>;
export type FoundationLayer = z.infer<typeof foundationLayerSchema>;
export type FoundationOrder = z.infer<typeof foundationOrderSchema>;
export type Foundation = z.infer<typeof foundationSchema>;

const span = (v: { a: { x: number; y: number }; b: { x: number; y: number } }) =>
  Math.hypot(v.b.x - v.a.x, v.b.y - v.a.y);
const empty = (): Foundation => ({
  strips: [],
  slab: null,
  layers: [],
  groundMm: null,
  skippedWallIds: [],
  outline: null,
  features: [],
  orders: [],
  sheets: [],
  meshes: [],
  blockTypes: [],
  blockWalls: [],
  barTypes: [],
  bars: [],
});
const isEmpty = (f: Foundation) =>
  !f.strips.length &&
  !f.slab &&
  !f.layers.length &&
  f.groundMm === null &&
  !f.skippedWallIds.length &&
  !f.outline &&
  !f.features.length &&
  !f.orders.length &&
  !f.sheets.length &&
  !f.meshes.length &&
  !f.blockTypes.length &&
  !f.blockWalls.length &&
  !f.barTypes.length &&
  !f.bars.length &&
  !f.dig;
/** Úsek přesně podle typu pasu. */
export const plainSegment = (
  id: Id,
  place: { wallId: Id } | { axis: NonNullable<FoundationSegment['axis']> },
): FoundationSegment => ({
  id,
  wallId: null,
  axis: null,
  fromMm: 0,
  toMm: null,
  offsetMm: 0,
  startExtMm: 0,
  endExtMm: 0,
  widthMm: null,
  heightMm: null,
  topMm: null,
  formwork: null,
  stage: null,
  ...place,
});
const defined = <T extends object>(v: T) =>
  Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)) as Partial<T>;
type D = Draft<Project>;
function stripOf(d: D, stripId: Id) {
  const strip = d.foundation?.strips.find((s) => s.id === stripId);
  if (!strip) throw new CommandError('Základový pas neexistuje.');
  return strip;
}
/** Bednění na úseku pasu. */
const blocksOn = (d: D, stripId: Id, runId: Id) =>
  (d.foundation?.blockWalls ?? []).filter(
    ({ place }) => place.kind === 'strip' && place.stripId === stripId && place.runId === runId,
  );
/** Výztuž přejde z úseku na úseky, které ho nahradily. */
const moveBars = (d: D, stripId: Id, from: Id, to: Id[]) => {
  for (const g of d.foundation?.bars ?? []) {
    const hit = g.targets.some(
      (x) => x.kind === 'strip' && x.stripId === stripId && x.runId === from,
    );
    if (!hit) continue;
    const rest = g.targets.filter(
      (x) =>
        x.kind !== 'strip' ||
        x.stripId !== stripId ||
        x.runId === null ||
        (x.runId !== from && !to.includes(x.runId)),
    );
    g.targets = [...rest, ...to.map((runId) => ({ kind: 'strip' as const, stripId, runId }))];
  }
};
/** Výztuž na úseku bednění platí i pro jeho oddělenou část; zaniklý úsek vypadne. */
const moveWallBars = (d: D, from: Id, to: Id[]) => {
  for (const g of d.foundation?.bars ?? [])
    if (g.targets.some((x) => x.kind === 'blocks' && x.wallId === from))
      g.targets = [
        ...g.targets.filter(
          (x) => x.kind !== 'blocks' || !x.wallId || (x.wallId !== from && !to.includes(x.wallId)),
        ),
        ...to.map((wallId) => ({ kind: 'blocks' as const, wallId })),
      ];
};
/** Úsek pasu dostal jiné ID, bednění i výztuž na něm zůstávají. */
const moveBlocks = (d: D, stripId: Id, from: Id, runId: Id) => {
  moveBars(d, stripId, from, [runId]);
  for (const w of blocksOn(d, stripId, from)) w.place = { kind: 'strip', stripId, runId };
};
/** Spojí bednění z navazujících úseků do jednoho; různé nastavení nesmí zmizet. */
const joinBlocks = (d: D, stripId: Id, from: Id[], runId: Id, shifts: number[]) => {
  for (const x of from) moveBars(d, stripId, x, [runId]);
  const lists = from.map((x) => blocksOn(d, stripId, x));
  if (!lists.some((x) => x.length)) return;
  const shape = (w: FormBlockWall) =>
    JSON.stringify({
      ...w,
      ...{ id: 0, place: 0, startExtMm: 0, endExtMm: 0, startJoin: 0, endJoin: 0 },
      ...{ openings: 0, starts: 0, fixed: 0, fillFixes: 0 },
    });
  const [first, ...rest] = lists.map((x) => x[0]);
  if (
    lists.some((x) => x.length !== 1) ||
    rest.some((x) => shape(x!) !== shape(first!)) ||
    lists.some((x, i) => (i > 0 && x[0]!.startExtMm) || (i < lists.length - 1 && x[0]!.endExtMm))
  )
    throw new CommandError('Úseky mají různé ztracené bednění. Nejdřív ho sjednoťte.');
  const parts = lists.map((x) => x[0]!);
  const { endExtMm, endJoin } = parts.at(-1)!;
  const moved = parts.map((w, i) => {
    const by = shifts[i]! + (i ? parts[0]!.startExtMm : 0);
    return {
      openings: w.openings.map((x) => ({ ...x, fromMm: x.fromMm + by, toMm: x.toMm + by })),
      fixed: w.fixed.map((x) => ({ ...x, atMm: x.atMm + by })),
    };
  });
  Object.assign(first!, {
    endExtMm,
    endJoin,
    openings: moved.flatMap((x) => x.openings),
    fixed: moved.flatMap((x) => x.fixed),
    fillFixes: parts.flatMap((x) => x.fillFixes),
  });
  first!.place = { kind: 'strip', stripId, runId };
  const gone = new Set(rest.map((x) => x!.id));
  for (const x of gone) moveWallBars(d, x, [first!.id]);
  d.foundation!.blockWalls = d.foundation!.blockWalls.filter((x) => !gone.has(x.id));
};
const floorExists = (d: D, floorId: Id) => {
  if (!d.floors[floorId]) throw new CommandError(`Podlaží ${floorId} neexistuje.`);
};
function wallLength(d: D, wallId: Id) {
  const w = d.walls[wallId];
  const a = w && d.wallNodes[w.startNode];
  const b = w && d.wallNodes[w.endNode];
  if (!a || !b) throw new CommandError(`Stěna ${wallId} neexistuje.`);
  return span({ a, b });
}

const saveInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(stripFields).partial().shape,
  /** Nové úseky s vlastní osou mimo stěny. */
  axes: z.array(axis).max(200).optional(),
});
/** Založí pas, nebo změní poslaná pole existujícího pasu. */
export const saveFoundationStrip = defineCommand<z.infer<typeof saveInput>>(
  'foundation.saveStrip',
  (draft, payload, ctx) => {
    const { id: stripId, axes = [], ...changes } = payload;
    const strips = draft.foundation?.strips ?? [];
    const old = strips.find((s) => s.id === stripId);
    if (stripId && !old) throw new CommandError('Základový pas neexistuje.');
    const parsed = foundationStripSchema.safeParse({
      topMm: null,
      concrete: '',
      blocks: null,
      rebarKgPerM: null,
      formwork: null,
      stage: null,
      wallIds: [],
      ...old,
      ...defined(changes),
      id: old?.id ?? ctx.ids.next(),
      segments: [
        ...(old?.segments ?? []),
        ...axes.map((axis) => plainSegment(ctx.ids.next(), { axis })),
      ],
    });
    if (!parsed.success) throw new CommandError('Zkontrolujte název, rozměry a stěny pasu.');
    for (const a of axes) floorExists(draft, a.floorId);
    // stěna rozdělená na úseky má přednost, jinak by na ní byl pas dvakrát
    const split = new Set(parsed.data.segments.map((s) => s.wallId));
    const next = {
      ...parsed.data,
      wallIds: [...new Set(parsed.data.wallIds)].filter((w) => !split.has(w)),
    };
    // stěna smazaná dřív nesmí uložení blokovat, nová musí existovat
    const missing = changes.wallIds && next.wallIds.find((w) => !draft.walls[w]);
    if (missing) throw new CommandError(`Stěna ${missing} neexistuje.`);
    draft.foundation ??= empty();
    if (old) draft.foundation.strips = strips.map((s) => (s.id === old.id ? next : s));
    else draft.foundation.strips.push(next);
  },
  saveInput,
);

export const removeFoundationStrip = defineCommand<{ id: Id }>(
  'foundation.removeStrip',
  (draft, payload) => {
    const f = draft.foundation;
    if (!f?.strips.some((s) => s.id === payload.id))
      throw new CommandError('Základový pas neexistuje.');
    f.strips = f.strips.filter((s) => s.id !== payload.id);
    const work = draft.pipework;
    if (work?.passages.some((x) => x.stripId === payload.id))
      work.passages = work.passages.filter((x) => x.stripId !== payload.id);
    if (isEmpty(f)) delete draft.foundation;
  },
  z.strictObject({ id }),
);

const segmentInput = z.strictObject({
  stripId: id,
  id: id.optional(),
  ...z.strictObject(segmentFields).partial().shape,
});
/**
 * Změní poslaná pole úseku. Bez id založí nový úsek na stěně (wallId) nebo s vlastní osou (axis);
 * stěna, pod kterou byl pas celý podle typu, se tím změní na úsek.
 */
export const saveFoundationSegment = defineCommand<z.infer<typeof segmentInput>>(
  'foundation.saveSegment',
  (draft, { stripId, id: segmentId, ...changes }, ctx) => {
    const strip = stripOf(draft, stripId);
    const old = strip.segments.find((s) => s.id === segmentId);
    if (segmentId && !old) throw new CommandError('Úsek pasu neexistuje.');
    const parsed = foundationSegmentSchema.safeParse({
      ...(old ?? { ...plainSegment(ctx.ids.next(), {} as { wallId: Id }) }),
      ...defined(changes),
    });
    if (!parsed.success)
      throw new CommandError(
        'Zkontrolujte délku a rozměry úseku. Úsek leží buď na stěně, nebo má vlastní osu.',
      );
    const next = parsed.data;
    if (changes.wallId) {
      const { wallId } = changes;
      wallLength(draft, wallId);
      if (!old && strip.wallIds.includes(wallId)) moveBlocks(draft, stripId, wallId, next.id);
      strip.wallIds = strip.wallIds.filter((w) => w !== wallId);
    }
    if (changes.axis) floorExists(draft, changes.axis.floorId);
    if (old) strip.segments = strip.segments.map((s) => (s.id === old.id ? next : s));
    else strip.segments.push(next);
  },
  segmentInput,
);

/** Rozdělí úsek v zadané vzdálenosti od jeho začátku. Bez id rozdělí celou stěnu wallId. */
export const splitFoundationSegment = defineCommand<{
  stripId: Id;
  id?: Id | undefined;
  wallId?: Id | undefined;
  atMm: number;
}>(
  'foundation.splitSegment',
  (draft, { stripId, id: segmentId, wallId, atMm }, ctx) => {
    const strip = stripOf(draft, stripId);
    let first = strip.segments.find((s) => s.id === segmentId);
    if (!first) {
      if (segmentId || !wallId || !strip.wallIds.includes(wallId))
        throw new CommandError('Úsek pasu neexistuje.');
      first = plainSegment(ctx.ids.next(), { wallId });
    }
    const total = first.axis
      ? span(first.axis)
      : (first.toMm ?? wallLength(draft, first.wallId!)) - first.fromMm;
    if (!(atMm >= 1 && atMm <= total - 1))
      throw new CommandError('Úsek lze rozdělit jen uvnitř jeho délky.');
    const next = {
      ...structuredClone(isDraft(first) ? current(first) : first),
      id: ctx.ids.next(),
      startExtMm: 0,
    };
    if (first.axis) {
      const { a, b } = first.axis;
      const k = atMm / total;
      const at = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      first.axis = { ...first.axis, b: at };
      next.axis = { ...next.axis!, a: at };
    } else {
      next.fromMm = first.fromMm + atMm;
      first.toMm = next.fromMm;
    }
    first.endExtMm = 0;
    if (!segmentId) moveBlocks(draft, stripId, wallId!, first.id);
    moveBars(draft, stripId, first.id, [first.id, next.id]);
    for (const w of blocksOn(draft, stripId, first.id)) {
      const second = structuredClone(isDraft(w) ? current(w) : w);
      // místo dělení měřené od začátku bednění
      const cut = atMm + first.startExtMm + w.startExtMm;
      const id = ctx.ids.next();
      moveWallBars(draft, w.id, [w.id, id]);
      draft.foundation!.blockWalls.push({
        ...second,
        id,
        place: { kind: 'strip', stripId, runId: next.id },
        startExtMm: 0,
        startJoin: 'bond',
        starts: [],
        // oprava výplně zůstane jednou, u první části
        fillFixes: [],
        openings: second.openings.flatMap((x) =>
          x.toMm > cut
            ? [
                {
                  ...x,
                  fromMm: Math.max(0, x.fromMm - cut),
                  toMm: x.toMm - cut,
                },
              ]
            : [],
        ),
        fixed: second.fixed.flatMap((x) =>
          x.atMm + x.lengthMm / 2 >= cut ? [{ ...x, atMm: x.atMm - cut }] : [],
        ),
      });
      w.endExtMm = 0;
      w.endJoin = 'bond';
      w.openings = w.openings.flatMap((x) =>
        x.fromMm < cut ? [{ ...x, toMm: Math.min(cut, x.toMm) }] : [],
      );
      w.fixed = w.fixed.filter((x) => x.atMm + x.lengthMm / 2 < cut);
    }
    if (!segmentId) {
      strip.wallIds = strip.wallIds.filter((w) => w !== wallId);
      strip.segments.push(first);
    }
    strip.segments.splice(strip.segments.findIndex((s) => s.id === first.id) + 1, 0, next);
  },
  z.strictObject({ stripId: id, id: id.optional(), wallId: id.optional(), atMm: z.number() }),
);

/** Spojí dva navazující úseky se stejnými rozměry; zůstane ID prvního po směru osy. */
export const joinFoundationSegments = defineCommand<{ stripId: Id; ids: Id[] }>(
  'foundation.joinSegments',
  (draft, { stripId, ids }) => {
    const strip = stripOf(draft, stripId);
    const pair = ids.map((x) => strip.segments.find((s) => s.id === x));
    const follows = (a: FoundationSegment, b: FoundationSegment) => {
      if (a.axis && b.axis) {
        const [u, v] = [a.axis, b.axis];
        const turn = (u.b.x - u.a.x) * (v.b.y - v.a.y) - (u.b.y - u.a.y) * (v.b.x - v.a.x);
        const same = (u.b.x - u.a.x) * (v.b.x - v.a.x) + (u.b.y - u.a.y) * (v.b.y - v.a.y) > 0;
        return (
          u.floorId === v.floorId &&
          span({ a: u.b, b: v.a }) <= 1 &&
          same &&
          Math.abs(turn) <= 1e-6 * span(u) * span(v)
        );
      }
      return !!a.wallId && a.wallId === b.wallId && Math.abs((a.toMm ?? -9) - b.fromMm) <= 1;
    };
    const [x, y] = pair;
    if (pair.length !== 2 || !x || !y || x === y)
      throw new CommandError('Spojit lze dva úseky téhož pasu.');
    const [a, b] = follows(x, y) ? [x, y] : [y, x];
    if (!follows(a, b)) throw new CommandError('Úseky na sebe nenavazují v jedné přímce.');
    const shape = (s: FoundationSegment) =>
      JSON.stringify([
        s.offsetMm,
        s.widthMm,
        s.heightMm,
        s.topMm,
        s.stage,
        s.formwork && [s.formwork.left, s.formwork.right],
      ]);
    if (shape(a) !== shape(b) || a.endExtMm || b.startExtMm)
      throw new CommandError('Úseky mají různé rozměry, posun, bednění nebo etapu.');
    const step = a.axis && b.axis ? span({ a: a.axis.a, b: b.axis.a }) : b.fromMm - a.fromMm;
    joinBlocks(draft, stripId, [a.id, b.id], a.id, [0, step + a.startExtMm]);
    if (a.axis && b.axis) a.axis.b = b.axis.b;
    a.toMm = b.toMm;
    a.endExtMm = b.endExtMm;
    if (a.formwork && b.formwork) a.formwork.end = b.formwork.end;
    strip.segments = strip.segments.filter((s) => s.id !== b.id);
  },
  z.strictObject({ stripId: id, ids: z.array(id).length(2) }),
);

/** Odebere úsek; zbytek pasu zůstane. */
export const removeFoundationSegment = defineCommand<{ stripId: Id; id: Id }>(
  'foundation.removeSegment',
  (draft, { stripId, id: segmentId }) => {
    const strip = stripOf(draft, stripId);
    if (!strip.segments.some((s) => s.id === segmentId))
      throw new CommandError('Úsek pasu neexistuje.');
    strip.segments = strip.segments.filter((s) => s.id !== segmentId);
  },
  z.strictObject({ stripId: id, id }),
);

/** Zruší úseky na stěně a vrátí pod ni pas v celé délce podle typu. */
export const resetFoundationWall = defineCommand<{ stripId: Id; wallId: Id }>(
  'foundation.resetWall',
  (draft, { stripId, wallId }) => {
    const strip = stripOf(draft, stripId);
    wallLength(draft, wallId);
    const parts = strip.segments
      .filter((s) => s.wallId === wallId)
      .sort((x, y) => x.fromMm - y.fromMm);
    joinBlocks(
      draft,
      stripId,
      parts.map((s) => s.id),
      wallId,
      parts.map((s) => s.fromMm - s.startExtMm),
    );
    strip.segments = strip.segments.filter((s) => s.wallId !== wallId);
    if (!strip.wallIds.includes(wallId)) strip.wallIds.push(wallId);
  },
  z.strictObject({ stripId: id, wallId: id }),
);

/** Odebere z pasu stěny, které už v půdorysu nejsou. */
export const cleanFoundationStrip = defineCommand<{ id: Id }>(
  'foundation.cleanStrip',
  (draft, payload) => {
    const strip = stripOf(draft, payload.id);
    strip.wallIds = strip.wallIds.filter((w) => draft.walls[w]);
    strip.segments = strip.segments.filter((s) => !s.wallId || draft.walls[s.wallId]);
    forgetLostWalls(draft);
  },
  z.strictObject({ id }),
);

const usesWall = (f: Draft<Foundation>, wallId: Id) =>
  f.strips.some((s) => s.wallIds.includes(wallId) || s.segments.some((x) => x.wallId === wallId));
/** Tvar smazané stěny drží jen, dokud na ni některý pas odkazuje. */
function forgetLostWalls(d: D) {
  const f = d.foundation;
  if (!f?.lostWalls) return;
  const left = f.lostWalls.filter((x) => !d.walls[x.wallId] && usesWall(f, x.wallId));
  if (left.length) f.lostWalls = left;
  else delete f.lostWalls;
}
/** Před smazáním stěny si zapamatuje její osu, pokud pod ní vede pas. */
export function rememberLostWall(d: D, wallId: Id): void {
  const f = d.foundation;
  const w = d.walls[wallId];
  const a = w && d.wallNodes[w.startNode];
  const b = w && d.wallNodes[w.endNode];
  if (!f || !a || !b || span({ a, b }) < 1 || !usesWall(f, wallId)) return;
  const at = (n: { x: number; y: number }) => ({ x: n.x, y: n.y });
  f.lostWalls = [
    ...(f.lostWalls ?? []).filter((x) => x.wallId !== wallId),
    { wallId, floorId: w.floorId, a: at(a), b: at(b) },
  ];
}
/**
 * Pas po smazané stěně převezme její poslední tvar jako vlastní osu, nebo se přiváže k jiné stěně
 * (toWallId). Rozměry, odchylky, bednění i výztuž na úsecích zůstanou.
 */
export const adoptLostWall = defineCommand<{ id: Id; wallId: Id; toWallId?: Id | undefined }>(
  'foundation.adoptLostWall',
  (draft, { id: stripId, wallId, toWallId }, ctx) => {
    const strip = stripOf(draft, stripId);
    const f = draft.foundation!;
    if (draft.walls[wallId]) throw new CommandError('Stěna v půdorysu stále je.');
    const whole = strip.wallIds.includes(wallId);
    if (!whole && !strip.segments.some((s) => s.wallId === wallId))
      throw new CommandError('Pas pod touto stěnou nevede.');
    if (toWallId) {
      wallLength(draft, toWallId);
      if (strip.wallIds.includes(toWallId) || strip.segments.some((s) => s.wallId === toWallId))
        throw new CommandError('Pas už pod vybranou stěnou vede.');
      if (whole) {
        strip.wallIds = strip.wallIds.map((w) => (w === wallId ? toWallId : w));
        moveBlocks(draft, stripId, wallId, toWallId);
      }
      for (const s of strip.segments) if (s.wallId === wallId) s.wallId = toWallId;
    } else {
      const last = f.lostWalls?.find((x) => x.wallId === wallId);
      if (!last) throw new CommandError('Poslední tvar stěny není uložený. Nakreslete osu znovu.');
      floorExists(draft, last.floorId);
      const total = span(last);
      const at = (mm: number) => ({
        x: last.a.x + ((last.b.x - last.a.x) * mm) / total,
        y: last.a.y + ((last.b.y - last.a.y) * mm) / total,
      });
      const axisOf = (from: number, to: number | null) => ({
        floorId: last.floorId,
        a: at(Math.min(from, total)),
        b: at(Math.min(to ?? total, total)),
      });
      if (whole) {
        const next = plainSegment(ctx.ids.next(), { axis: axisOf(0, null) });
        strip.wallIds = strip.wallIds.filter((w) => w !== wallId);
        moveBlocks(draft, stripId, wallId, next.id);
        strip.segments.push(next);
      }
      for (const s of strip.segments) {
        if (s.wallId !== wallId) continue;
        const own = axisOf(s.fromMm, s.toMm);
        if (span(own) < 1) continue;
        Object.assign(s, { wallId: null, axis: own, fromMm: 0, toMm: null });
      }
    }
    forgetLostWalls(draft);
  },
  z.strictObject({ id, wallId: id, toWallId: id.optional() }),
);

const setInput = foundationSchema
  .omit({
    lostWalls: true,
    strips: true,
    features: true,
    orders: true,
    sheets: true,
    meshes: true,
    blockTypes: true,
    blockWalls: true,
    barTypes: true,
    bars: true,
  })
  .partial()
  .extend({ dig: foundationDigSchema.nullable().optional() });
/** Nastaví desku, její obrys, vrstvy pod ní, výkop nebo stěny vědomě bez pasu. Mění jen poslaná pole. */
export const setFoundation = defineCommand<z.infer<typeof setInput>>(
  'foundation.set',
  (draft, payload) => {
    const parsed = setInput.safeParse(payload);
    if (!parsed.success) throw new CommandError('Zkontrolujte rozměry desky a vrstev.');
    const next = {
      ...(draft.foundation ?? empty()),
      ...defined(parsed.data),
    } as Foundation;
    if (!next.dig) delete next.dig;
    if (isEmpty(next)) delete draft.foundation;
    else draft.foundation = next;
  },
  setInput,
);

const featureInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(featureFields).partial().shape,
});
/** Založí otvor, kapsu, zesílení nebo zvýšení desky, nebo změní poslaná pole. */
export const saveFoundationFeature = defineCommand<z.infer<typeof featureInput>>(
  'foundation.saveFeature',
  (draft, { id: featureId, ...changes }, ctx) => {
    const features = draft.foundation?.features ?? [];
    const old = features.find((x) => x.id === featureId);
    if (featureId && !old) throw new CommandError('Tvar v desce neexistuje.');
    const parsed = foundationFeatureSchema.safeParse({
      name: '',
      depthMm: null,
      cutsLayers: null,
      cutsMesh: null,
      ...old,
      ...defined(changes),
      ...(changes.kind === 'opening' && { depthMm: null }),
      id: old?.id ?? ctx.ids.next(),
    });
    if (!parsed.success)
      throw new CommandError(
        'Zkontrolujte rozměry a hloubku. Otvor vede skrz, ostatní mají hloubku.',
      );
    draft.foundation ??= empty();
    if (old) draft.foundation.features = features.map((x) => (x.id === old.id ? parsed.data : x));
    else draft.foundation.features.push(parsed.data);
  },
  featureInput,
);

export const removeFoundationFeature = defineCommand<{ id: Id }>(
  'foundation.removeFeature',
  (draft, payload) => {
    const f = draft.foundation;
    if (!f?.features.some((x) => x.id === payload.id))
      throw new CommandError('Tvar v desce neexistuje.');
    f.features = f.features.filter((x) => x.id !== payload.id);
    if (isEmpty(f)) delete draft.foundation;
  },
  z.strictObject({ id }),
);

const orderInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(orderFields).partial().shape,
});
/** Založí objednávku betonu, nebo změní poslaná pole. Část betonáže je vždy jen v jedné. */
export const saveFoundationOrder = defineCommand<z.infer<typeof orderInput>>(
  'foundation.saveOrder',
  (draft, { id: orderId, ...changes }, ctx) => {
    const f = draft.foundation;
    if (!f) throw new CommandError('Základy zatím nejsou zadané.');
    const old = f.orders.find((x) => x.id === orderId);
    if (orderId && !old) throw new CommandError('Objednávka neexistuje.');
    const parsed = foundationOrderSchema.safeParse({
      parts: [],
      date: '',
      reservePct: 0,
      extraM3: 0,
      stepM3: null,
      truckM3: null,
      overrideM3: null,
      reason: '',
      ...old,
      ...defined(changes),
      id: old?.id ?? ctx.ids.next(),
    });
    if (!parsed.success)
      throw new CommandError(
        'Zkontrolujte název a čísla objednávky. K ručně opravenému množství patří důvod.',
      );
    const next = { ...parsed.data, parts: [...new Set(parsed.data.parts)] };
    for (const x of f.orders)
      if (x.id !== next.id) x.parts = x.parts.filter((k) => !next.parts.includes(k));
    if (old) f.orders = f.orders.map((x) => (x.id === old.id ? next : x));
    else f.orders.push(next);
  },
  orderInput,
);

export const removeFoundationOrder = defineCommand<{ id: Id }>(
  'foundation.removeOrder',
  (draft, payload) => {
    const f = draft.foundation;
    if (!f?.orders.some((x) => x.id === payload.id))
      throw new CommandError('Objednávka neexistuje.');
    f.orders = f.orders.filter((x) => x.id !== payload.id);
    if (isEmpty(f)) delete draft.foundation;
  },
  z.strictObject({ id }),
);

const sheetInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(meshSheetFields).partial().shape,
});
/** Založí typ tabule sítě, nebo změní poslaná pole. */
export const saveMeshSheet = defineCommand<z.infer<typeof sheetInput>>(
  'foundation.saveSheet',
  (draft, { id: sheetId, ...changes }, ctx) => {
    const sheets = draft.foundation?.sheets ?? [];
    const old = sheets.find((x) => x.id === sheetId);
    if (sheetId && !old) throw new CommandError('Typ tabule neexistuje.');
    const parsed = meshSheetSchema.safeParse({
      maker: '',
      pitchLMm: null,
      pitchWMm: null,
      wireLMm: null,
      wireWMm: null,
      ends: null,
      kgPerPiece: null,
      perPack: null,
      cutLossMm: 0,
      source: '',
      stock: [],
      ...old,
      ...defined(changes),
      id: old?.id ?? ctx.ids.next(),
    });
    if (!parsed.success) throw new CommandError('Zkontrolujte název a rozměry tabule.');
    draft.foundation ??= empty();
    if (old) draft.foundation.sheets = sheets.map((x) => (x.id === old.id ? parsed.data : x));
    else draft.foundation.sheets.push(parsed.data);
  },
  sheetInput,
);

export const removeMeshSheet = defineCommand<{ id: Id }>(
  'foundation.removeSheet',
  (draft, payload) => {
    const f = draft.foundation;
    if (!f?.sheets.some((x) => x.id === payload.id))
      throw new CommandError('Typ tabule neexistuje.');
    if (f.meshes.some((x) => x.sheetId === payload.id))
      throw new CommandError('Tabuli používá vrstva sítě. Nejdřív ve vrstvě vyberte jinou.');
    f.sheets = f.sheets.filter((x) => x.id !== payload.id);
    if (isEmpty(f)) delete draft.foundation;
  },
  z.strictObject({ id }),
);

const meshInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(meshLayerFields).partial().shape,
  /** Díly návrhu; id nového dílu doplní příkaz. */
  pieces: z
    .array(meshPieceSchema.partial({ id: true, locked: true }))
    .max(5000)
    .optional(),
});
/** Pole, která mění tvar nebo význam položených dílů. */
const LAYING = ['sheetId', 'angleDeg'] as const;
/** Založí vrstvu sítě, změní poslaná pole nebo uloží pokládku. */
export const saveMeshLayer = defineCommand<z.infer<typeof meshInput>>(
  'foundation.saveMesh',
  (draft, { id: layerId, pieces, ...changes }, ctx) => {
    const f = draft.foundation;
    const old = f?.meshes.find((x) => x.id === layerId);
    if (layerId && !old) throw new CommandError('Vrstva sítě neexistuje.');
    // jiná tabule nebo natočení: staré díly už nic neznamenají
    const reset = !!old && LAYING.some((k) => changes[k] !== undefined && changes[k] !== old[k]);
    if (reset && !pieces && old.pieces.some((x) => x.locked))
      throw new CommandError('Ve vrstvě jsou zamčené díly. Nejdřív je odemkněte nebo smažte.');
    const parsed = meshLayerSchema.safeParse({
      sheetId: null,
      position: 'bottom',
      faceCoverMm: null,
      edgeCoverMm: null,
      angleDeg: 0,
      allowRotate: false,
      allowCuts: true,
      overlap: null,
      minCutMm: null,
      maxStack: null,
      jointShiftMm: null,
      corner: null,
      extent: null,
      exclusions: [],
      ...old,
      ...defined(changes),
      id: old?.id ?? ctx.ids.next(),
      pieces:
        pieces?.map((x) => ({ ...x, id: x.id ?? ctx.ids.next(), locked: x.locked ?? false })) ??
        (reset ? [] : (old?.pieces ?? [])),
    });
    if (!parsed.success) throw new CommandError('Zkontrolujte název, přesahy a krytí vrstvy sítě.');
    const next: MeshLayer = parsed.data;
    // prázdný seznam zruší omezení
    if (!next.jointAreas?.length) delete next.jointAreas;
    if (!next.joins?.length) delete next.joins;
    if (
      next.joins?.some((x) => x.layerId === next.id || !f?.meshes.some((m) => m.id === x.layerId))
    )
      throw new CommandError('Sousední vrstva sítě neexistuje.');
    if (new Set(next.pieces.map((x) => x.id)).size < next.pieces.length)
      throw new CommandError('Díly sítě mají stejné ID.');
    if (next.sheetId && !f?.sheets.some((x) => x.id === next.sheetId))
      throw new CommandError('Typ tabule neexistuje.');
    const target = (draft.foundation ??= empty());
    if (old) target.meshes = target.meshes.map((x) => (x.id === old.id ? next : x));
    else target.meshes.push(next);
  },
  meshInput,
);

export const removeMeshLayer = defineCommand<{ id: Id }>(
  'foundation.removeMesh',
  (draft, payload) => {
    const f = draft.foundation;
    if (!f?.meshes.some((x) => x.id === payload.id))
      throw new CommandError('Vrstva sítě neexistuje.');
    f.meshes = f.meshes.filter((x) => x.id !== payload.id);
    for (const x of f.meshes) {
      const joins = x.joins?.filter((j) => j.layerId !== payload.id);
      if (joins?.length) x.joins = joins;
      else delete x.joins;
    }
    if (isEmpty(f)) delete draft.foundation;
  },
  z.strictObject({ id }),
);

const typeInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(blockTypeFields).partial().shape,
});
/** Založí typ tvárnice, nebo změní poslaná pole. Ostatních typů se změna netýká. */
export const saveBlockType = defineCommand<z.infer<typeof typeInput>>(
  'foundation.saveBlockType',
  (draft, { id: typeId, ...changes }, ctx) => {
    const types = draft.foundation?.blockTypes ?? [];
    const old = types.find((x) => x.id === typeId);
    if (typeId && !old) throw new CommandError('Typ tvárnice neexistuje.');
    const parsed = blockTypeSchema.safeParse({
      maker: '',
      code: '',
      bedJointMm: 0,
      headJointMm: 0,
      beddingMm: 0,
      fill: null,
      laying: { cuts: null, cutAtMm: [], minCutMm: null, kerfMm: null, bondMm: null },
      maxPourMm: null,
      source: '',
      date: '',
      ...old,
      ...defined(changes),
      id: old?.id ?? ctx.ids.next(),
    });
    if (!parsed.success)
      throw new CommandError('Zkontrolujte název a rozměry tvárnice. Typ potřebuje běžný kus.');
    draft.foundation ??= empty();
    if (old) draft.foundation.blockTypes = types.map((x) => (x.id === old.id ? parsed.data : x));
    else draft.foundation.blockTypes.push(parsed.data);
  },
  typeInput,
);

export const removeBlockType = defineCommand<{ id: Id }>(
  'foundation.removeBlockType',
  (draft, payload) => {
    const f = draft.foundation;
    if (!f?.blockTypes.some((x) => x.id === payload.id))
      throw new CommandError('Typ tvárnice neexistuje.');
    if (f.blockWalls.some((x) => x.typeId === payload.id))
      throw new CommandError('Typ používá bednění. Nejdřív u něj vyberte jiný.');
    f.blockTypes = f.blockTypes.filter((x) => x.id !== payload.id);
    if (isEmpty(f)) delete draft.foundation;
  },
  z.strictObject({ id }),
);

const wallChanges = z.strictObject(blockWallFields).partial().shape;
const checkBlockWall = (d: D, w: FormBlockWall) => {
  const f = d.foundation;
  if (!f?.blockTypes.some((x) => x.id === w.typeId))
    throw new CommandError('Typ tvárnice neexistuje.');
  const { place } = w;
  if (place.kind === 'own') {
    floorExists(d, place.floorId);
    if (span(place) < 1) throw new CommandError('Bednění má nulovou délku.');
  }
};
const addBlocksInput = z.strictObject({
  ...wallChanges,
  typeId: id,
  places: z.array(blockPlaceSchema).min(1).max(500),
});
/** Založí bednění na vybraných úsecích pasů nebo samostatné stěny se společným nastavením. */
export const addBlockWalls = defineCommand<z.infer<typeof addBlocksInput>>(
  'foundation.addBlockWalls',
  (draft, { places, ...fields }, ctx) => {
    for (const place of places) {
      if (place.kind === 'strip') {
        const strip = stripOf(draft, place.stripId);
        if (
          !strip.wallIds.includes(place.runId) &&
          !strip.segments.some((s) => s.id === place.runId)
        )
          throw new CommandError('Úsek pasu neexistuje.');
        if (blocksOn(draft, place.stripId, place.runId).length)
          throw new CommandError('Na úseku už ztracené bednění je.');
      }
      const parsed = blockWallSchema.safeParse({
        align: 'axis',
        offsetMm: 0,
        startExtMm: 0,
        endExtMm: 0,
        rows: 1,
        targetMm: null,
        concrete: '',
        stage: null,
        startJoin: 'bond',
        endJoin: 'bond',
        openings: [],
        starts: [],
        fixed: [],
        rowStages: [],
        fillFixes: [],
        rebarKgPerM: null,
        ...defined(fields),
        place,
        id: ctx.ids.next(),
      });
      if (!parsed.success) throw new CommandError('Zkontrolujte počet řad a posuny bednění.');
      checkBlockWall(draft, parsed.data);
      draft.foundation!.blockWalls.push(parsed.data);
    }
  },
  addBlocksInput,
);

const saveBlocksInput = z.strictObject({ ids: z.array(id).min(1).max(2000), ...wallChanges });
/** Změní poslaná pole na všech vybraných úsecích bednění. */
export const saveBlockWalls = defineCommand<z.infer<typeof saveBlocksInput>>(
  'foundation.saveBlockWalls',
  (draft, { ids, ...changes }) => {
    const f = draft.foundation;
    for (const wallId of new Set(ids)) {
      const i = f?.blockWalls.findIndex((x) => x.id === wallId) ?? -1;
      if (!f || i < 0) throw new CommandError('Ztracené bednění neexistuje.');
      const parsed = blockWallSchema.safeParse({ ...f.blockWalls[i]!, ...defined(changes) });
      if (!parsed.success) throw new CommandError('Zkontrolujte počet řad a posuny bednění.');
      checkBlockWall(draft, parsed.data);
      f.blockWalls[i] = parsed.data;
    }
  },
  saveBlocksInput,
);

export const removeBlockWalls = defineCommand<{ ids: Id[] }>(
  'foundation.removeBlockWalls',
  (draft, { ids }) => {
    const f = draft.foundation;
    if (!f || ids.some((x) => !f.blockWalls.some((w) => w.id === x)))
      throw new CommandError('Ztracené bednění neexistuje.');
    f.blockWalls = f.blockWalls.filter((x) => !ids.includes(x.id));
    if (isEmpty(f)) delete draft.foundation;
  },
  z.strictObject({ ids: z.array(id).min(1).max(2000) }),
);

const barTypeInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(barTypeFields).partial().shape,
});
/** Založí ocel s průměrem, nebo změní poslaná pole. */
export const saveBarType = defineCommand<z.infer<typeof barTypeInput>>(
  'foundation.saveBarType',
  (draft, { id: typeId, ...changes }, ctx) => {
    const types = draft.foundation?.barTypes ?? [];
    const old = types.find((x) => x.id === typeId);
    if (typeId && !old) throw new CommandError('Ocel neexistuje.');
    const parsed = barTypeSchema.safeParse({
      kgPerM: null,
      source: '',
      lengthsMm: [],
      kerfMm: 0,
      lapMm: null,
      minPieceMm: null,
      stock: [],
      ...old,
      ...defined(changes),
      id: old?.id ?? ctx.ids.next(),
    });
    if (!parsed.success) throw new CommandError('Zkontrolujte označení, průměr a délky oceli.');
    const next = parsed.data;
    if (
      types.some(
        (x) => x.id !== next.id && x.name === next.name && x.diameterMm === next.diameterMm,
      )
    )
      throw new CommandError('Ocel s tímto označením a průměrem už je zadaná.');
    draft.foundation ??= empty();
    if (old) draft.foundation.barTypes = types.map((x) => (x.id === old.id ? next : x));
    else draft.foundation.barTypes.push(next);
  },
  barTypeInput,
);

export const removeBarType = defineCommand<{ id: Id }>(
  'foundation.removeBarType',
  (draft, payload) => {
    const f = draft.foundation;
    if (!f?.barTypes.some((x) => x.id === payload.id)) throw new CommandError('Ocel neexistuje.');
    if (f.bars.some((x) => x.typeId === payload.id))
      throw new CommandError('Ocel používá položka výztuže. Nejdřív u ní vyberte jinou.');
    f.barTypes = f.barTypes.filter((x) => x.id !== payload.id);
    if (isEmpty(f)) delete draft.foundation;
  },
  z.strictObject({ id }),
);

const barsInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(barGroupFields).partial().shape,
});
/** Založí položku výztuže, nebo změní poslaná pole. */
export const saveBars = defineCommand<z.infer<typeof barsInput>>(
  'foundation.saveBars',
  (draft, { id: groupId, ...changes }, ctx) => {
    const f = draft.foundation;
    const old = f?.bars.find((x) => x.id === groupId);
    if (groupId && !old) throw new CommandError('Položka výztuže neexistuje.');
    const parsed = barGroupSchema.safeParse({
      name: '',
      shape: null,
      coverMm: null,
      stage: null,
      note: '',
      ...old,
      ...defined(changes),
      id: old?.id ?? ctx.ids.next(),
    });
    if (!parsed.success)
      throw new CommandError('Zkontrolujte značku, tvar, polohy a konstrukce výztuže.');
    const next: BarGroup = parsed.data;
    if (!f?.barTypes.some((x) => x.id === next.typeId)) throw new CommandError('Ocel neexistuje.');
    if (f.bars.some((x) => x.id !== next.id && x.mark === next.mark))
      throw new CommandError('Značka už patří jiné položce výztuže.');
    if (old) f.bars = f.bars.map((x) => (x.id === old.id ? next : x));
    else f.bars.push(next);
  },
  barsInput,
);

export const removeBars = defineCommand<{ id: Id }>(
  'foundation.removeBars',
  (draft, payload) => {
    const f = draft.foundation;
    if (!f?.bars.some((x) => x.id === payload.id))
      throw new CommandError('Položka výztuže neexistuje.');
    f.bars = f.bars.filter((x) => x.id !== payload.id);
    if (isEmpty(f)) delete draft.foundation;
  },
  z.strictObject({ id }),
);
