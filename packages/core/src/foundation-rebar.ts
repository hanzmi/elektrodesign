import { z } from 'zod';
import { type Id, isId } from './ids';

/** Výztuž pasů a ztraceného bednění po prutech. Všechny údaje dodá uživatel ze statiky. */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const name = z.string().trim().max(120);
const size = z.number().positive().max(100_000);
const at = z.number().min(0).max(1_000_000);
const shift = z.number().min(-20_000).max(20_000);
const count = z.int().min(1).max(10_000);

export const barTypeFields = {
  /** Třída nebo označení oceli. */
  name: name.min(1),
  diameterMm: z.number().positive().max(100),
  /** null = neznámá; zůstanou metry. */
  kgPerM: z.number().positive().max(100).nullable(),
  source: z.string().trim().max(500),
  /** Prodávané délky tyčí. */
  lengthsMm: z.array(size).max(10),
  kerfMm: z.number().min(0).max(100),
  /** Přesah styku; null = není schválený, prut se nesmí nastavit. */
  lapMm: size.nullable(),
  minPieceMm: size.nullable(),
  /** Zbytky, které už jsou na skladě. */
  stock: z.array(z.strictObject({ lengthMm: size, count })).max(100),
};
export const barTypeSchema = z.strictObject({ id, ...barTypeFields });

export const barTargetSchema = z.discriminatedUnion('kind', [
  /** runId null = všechny úseky pasu. */
  z.strictObject({ kind: z.literal('strip'), stripId: id, runId: id.nullable() }),
  /** wallId null = všechno ztracené bednění. */
  z.strictObject({ kind: z.literal('blocks'), wallId: id.nullable() }),
]);

export const BAR_SHAPES = ['straight', 'l', 'u', 'stirrup', 'other'] as const;
/** Jak jsou zadané kóty ramen ohýbaného prutu. */
export const BAR_REFS = ['sum', 'outer', 'axis'] as const;
export const barShapeSchema = z.strictObject({
  kind: z.enum(BAR_SHAPES),
  /** Schválený rozvin; pak se ramena, oblouky ani háky znovu nepočítají. */
  developedMm: size.nullable(),
  legsMm: z.array(size).max(20),
  /**
   * sum = rozvin je prostý součet ramen, outer = kóty k vnějším lícům, axis = k průsečíkům os; u
   * posledních dvou se odečtou oblouky podle vnitřního poloměru.
   */
  ref: z.enum(BAR_REFS),
  radiusMm: z.number().min(0).max(5000).nullable(),
  /** Počet ohybů o 90°. */
  bends: z.int().min(0).max(40),
  /** Háky a konce navíc dohromady. */
  hooksMm: z.number().min(0).max(20_000),
});

const zone = z
  .strictObject({ fromMm: at, toMm: at, spacingMm: size })
  .refine((v) => v.toMm > v.fromMm, 'Zóna má nulovou délku.');
export const barPlacingSchema = z.discriminatedUnion('kind', [
  /** Podélné pruty: počet v každé úrovni pasu nebo řadě tvárnic. */
  z.strictObject({
    kind: z.literal('along'),
    /** Výška os od spodku pasu; u bednění se nepoužije. */
    levels: z.array(z.strictObject({ fromBottomMm: at, count })).max(50),
    /** Řady tvárnic a počet prutů v každé z nich. */
    rows: z.array(z.strictObject({ row: z.int().min(1).max(100), count })).max(100),
    /** Prodloužení za konce osy (kotvení) nebo zkrácení o krytí; null = detail chybí. */
    startAddMm: shift.nullable(),
    endAddMm: shift.nullable(),
    /** Kde smí ležet styky, od začátku průběžného běhu; null = kdekoli. */
    lapZones: z
      .array(z.strictObject({ fromMm: at, toMm: at }))
      .max(100)
      .nullable(),
    /** Nejmenší vzájemný posun styků sousedních prutů; null = nepředepsaný. */
    staggerMm: size.nullable(),
  }),
  /** Svislé pruty, startovací pruty a třmínky v polohách podél běhu. */
  z.strictObject({
    kind: z.literal('across'),
    perPosition: count,
    rule: z.discriminatedUnion('kind', [
      /** Od první osy (od začátku) do poslední (od konce úseku) v rozteči nejvýš zadané. */
      z.strictObject({
        kind: z.literal('spacing'),
        /** null = ještě nezadané, poloha se nedomýšlí. */
        firstMm: at.nullable(),
        lastMm: at.nullable(),
        spacingMm: size.nullable(),
      }),
      /** Zóny s vlastní roztečí; společná hranice je jedna poloha. */
      z.strictObject({ kind: z.literal('zones'), zones: z.array(zone).max(50) }),
      /** Každá n-tá dutina tvárnic. */
      z.strictObject({ kind: z.literal('cavities'), every: z.int().min(1).max(100) }),
      z.strictObject({ kind: z.literal('manual'), atMm: z.array(at).max(5000) }),
    ]),
  }),
  /** Rohové L a U a napojení T nebo X; počet na jeden styk vybraných konstrukcí. */
  z.strictObject({ kind: z.literal('corner'), perCorner: count }),
  /** Jednotlivé kusy, například lemování prostupu. */
  z.strictObject({ kind: z.literal('single'), count }),
]);
export const barGroupFields = {
  /** Značka položky ve výkresu a v soupisu. */
  mark: name.min(1),
  name,
  typeId: id,
  targets: z.array(barTargetSchema).min(1).max(500),
  placing: barPlacingSchema,
  /** Zadáním spodní kóty se přímá položka „across“ označí jako svislá. */
  verticalStartMm: z.number().min(-100000).max(100000).nullable().optional(),
  /** Tvar jednoho kusu; u podélných prutů null = přímý prut podle délky běhu. */
  shape: barShapeSchema.nullable(),
  coverMm: z.number().min(0).max(1000).nullable(),
  stage: z.int().min(1).max(99).nullable(),
  note: z.string().trim().max(500),
};
export const barGroupSchema = z
  .strictObject({ id, ...barGroupFields })
  .refine((v) => v.placing.kind === 'along' || v.shape !== null, 'Chybí tvar prutu.');
export type BarType = z.infer<typeof barTypeSchema>;
export type BarTarget = z.infer<typeof barTargetSchema>;
export type BarShape = z.infer<typeof barShapeSchema>;
export type BarPlacing = z.infer<typeof barPlacingSchema>;
export type BarGroup = z.infer<typeof barGroupSchema>;
