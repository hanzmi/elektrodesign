import { z } from 'zod';
import { type Id, isId } from './ids';

/** Ztracené bednění nad pasem: typy tvárnic a postavené běhy. Hodnoty zadává uživatel. */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const name = z.string().trim().max(120);
const size = z.number().positive().max(20_000);
const joint = z.number().min(0).max(1000);
const shift = z.number().min(-10_000).max(10_000);
const level = z.number().min(-100_000).max(100_000);
const point = z.strictObject({ x: z.number().finite(), y: z.number().finite() });

export const BLOCK_PIECE_KINDS = ['normal', 'half', 'end', 'corner', 'special'] as const;
export const blockPieceSchema = z.strictObject({
  kind: z.enum(BLOCK_PIECE_KINDS),
  code: name,
  lengthMm: size,
  /** Dutiny od levého čela; null = výrobce je neudává nebo zatím nejsou zadané. */
  cavities: z
    .array(z.strictObject({ atMm: joint.max(20_000), lengthMm: size, widthMm: size }))
    .max(20)
    .nullable(),
  /** Plněné drážky v příčkách, litry na kus; patří k výplni počítané z dutin. */
  groovesL: z.number().min(0).max(10_000).nullable(),
  /** Výplň tohoto kusu v jednotce zvolené metody. */
  fill: z.number().positive().max(10_000).nullable(),
  /** Kusů na paletě a kusů, které už jsou na skladě. */
  perPallet: z.int().min(1).max(10_000).nullable(),
  stock: z.int().min(0).max(1_000_000),
});
export const BLOCK_FILL_METHODS = [
  'lPerPiece',
  'm3PerPiece',
  'lPerM2',
  'm3PerM2',
  'cavity',
] as const;
export const BLOCK_CUT_RULES = ['none', 'marked', 'any'] as const;
/** Pravidla kladení podle výrobce; null = nezadané. */
export const blockLayingSchema = z.strictObject({
  /** none = kusy se neřežou, marked = jen v povolených místech, any = kdekoli. */
  cuts: z.enum(BLOCK_CUT_RULES).nullable(),
  /** Povolená místa řezu od levého čela běžného kusu. */
  cutAtMm: z.array(size).max(50),
  minCutMm: size.nullable(),
  /** Prořez jednoho řezu; null = dořezy se mezi sebou nesdílejí. */
  kerfMm: z.number().min(0).max(100).nullable(),
  /** Nejmenší posun styčných spár sousedních řad. */
  bondMm: size.nullable(),
});
export const blockTypeFields = {
  name: name.min(1),
  maker: name,
  code: name,
  heightMm: size,
  widthMm: size,
  /** Výšková a podélná spára; 0 = suchá skladba. */
  bedJointMm: joint,
  headJointMm: joint,
  /** Zakládací vrstva pod první řadou. */
  beddingMm: joint,
  /** Rodina kusů; aspoň jeden běžný. */
  pieces: z
    .array(blockPieceSchema)
    .min(1)
    .max(30)
    .refine((v) => v.some((x) => x.kind === 'normal'), 'Chybí běžný kus.'),
  /** Jediná metoda výplně betonem; null = nezadaná. */
  fill: z
    .strictObject({
      method: z.enum(BLOCK_FILL_METHODS),
      /** Spotřeba na m² jedné pohledové strany; u ostatních metod null. */
      perM2: z.number().positive().max(100_000).nullable(),
      /** Doložená výplň dořezů podle délky, v jednotce metody na kus. */
      cuts: z
        .array(z.strictObject({ lengthMm: size, fill: z.number().positive().max(10_000) }))
        .max(50),
      /** Výrobce dovoluje počítat dořez poměrem délky. */
      byLength: z.boolean(),
      /** Na jakou skladbu se spotřeba vztahuje a odkud je. */
      note: z.string().trim().max(500),
    })
    .nullable(),
  laying: blockLayingSchema,
  /** Nejvyšší výška jedné betonáže podle výrobce; null = neudává. */
  maxPourMm: size.nullable(),
  source: z.string().trim().max(500),
  date: z.string().max(10),
};
export const blockTypeSchema = z.strictObject({ id, ...blockTypeFields });

export const blockPlaceSchema = z.discriminatedUnion('kind', [
  /** Úsek základového pasu; tvar i horní hrana se berou z něj. */
  z.strictObject({ kind: z.literal('strip'), stripId: id, runId: id }),
  /** Samostatná stěna v souřadnicích podlaží, výška nad ±0. */
  z.strictObject({ kind: z.literal('own'), floorId: id, a: point, b: point, baseMm: level }),
]);
const rowNumber = z.int().min(1).max(100);
/** Otvor nebo prostup; poloha od začátku úseku, výšky nad ±0. */
export const blockOpeningSchema = z
  .strictObject({
    name,
    fromMm: z.number().finite(),
    toMm: z.number().finite(),
    bottomMm: level,
    topMm: level,
  })
  .refine((v) => v.toMm > v.fromMm && v.topMm > v.bottomMm, 'Otvor má nulový rozměr.');
/** Ručně položený nebo zamčený kus; návrh ho nemění. */
export const blockFixedSchema = z.strictObject({
  row: rowNumber,
  /** Levý okraj od začátku úseku; v rohu může být záporný. */
  atMm: z.number().min(-20_000).max(1_000_000),
  lengthMm: size,
  kind: z.enum(BLOCK_PIECE_KINDS),
  code: name,
  /** Kus otočený o 180°; u nesymetrického se tím posunou dutiny. */
  turned: z.boolean().optional(),
});
export const BLOCK_JOINS = ['bond', 'butt'] as const;
export const blockWallFields = {
  typeId: id,
  /** Který líc nebo osa tvárnice lícuje s pasem, ve směru osy. */
  align: z.enum(['axis', 'left', 'right']),
  /** Další posun; kladný = vpravo ve směru osy. */
  offsetMm: shift,
  /** Přesah přes konec úseku; záporný = zkrácení. */
  startExtMm: shift,
  endExtMm: shift,
  rows: z.int().min(1).max(100),
  /** Cílová horní hrana nad ±0; null = bez cíle. */
  targetMm: level.nullable(),
  /** Označení výplňového betonu. */
  concrete: name,
  stage: z.int().min(1).max(99).nullable(),
  /** Napojení konců na jiné bednění: provázat po řadách, nebo na tupo. */
  startJoin: z.enum(BLOCK_JOINS),
  endJoin: z.enum(BLOCK_JOINS),
  openings: z.array(blockOpeningSchema).max(200),
  /** Délka prvního kusu řady zvolená ručně. */
  starts: z.array(z.strictObject({ row: rowNumber, lengthMm: size })).max(100),
  fixed: z.array(blockFixedSchema).max(5000),
  /** Řady betonované v jiné etapě než zbytek úseku. */
  rowStages: z
    .array(
      z
        .strictObject({ from: rowNumber, to: rowNumber, stage: z.int().min(1).max(99) })
        .refine((v) => v.to >= v.from, 'Poslední řada je před první.'),
    )
    .max(100),
  /** Orientační výztuž, kg na metr běhu; položka po prutech ji nahradí. */
  rebarKgPerM: z.number().positive().max(1000).nullable(),
  /** Ruční opravy výplně v litrech, kladné přidávají; bez důvodu nejdou. */
  fillFixes: z
    .array(
      z.strictObject({
        litres: z.number().min(-1_000_000).max(1_000_000),
        note: name.min(1),
      }),
    )
    .max(100),
};
/** Etapa řady; vlastní rozsah má přednost před etapou úseku. */
export const blockRowStage = (w: Pick<FormBlockWall, 'stage' | 'rowStages'>, row: number) =>
  w.rowStages.find((x) => row >= x.from && row <= x.to)?.stage ?? w.stage;
export const blockWallSchema = z.strictObject({ id, place: blockPlaceSchema, ...blockWallFields });
export type FormBlockPiece = z.infer<typeof blockPieceSchema>;
export type FormBlockType = z.infer<typeof blockTypeSchema>;
export type FormBlockPlace = z.infer<typeof blockPlaceSchema>;
export type FormBlockWall = z.infer<typeof blockWallSchema>;
export type BlockLaying = z.infer<typeof blockLayingSchema>;
export type BlockOpening = z.infer<typeof blockOpeningSchema>;
export type BlockFixed = z.infer<typeof blockFixedSchema>;
