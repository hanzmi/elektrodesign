import { z } from 'zod';
import { type Id, isId } from './ids';

/** Sítě v desce: typy tabulí, vrstvy výztuže a položené díly. Hodnoty zadává uživatel. */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const name = z.string().trim().max(120);
const size = z.number().positive().max(20_000);
const gap = z.number().min(0).max(5000);
const count = z.int().min(1).max(10_000);
const polygon = z
  .array(z.strictObject({ x: z.number().finite(), y: z.number().finite() }))
  .min(3)
  .max(500);

export const meshSheetFields = {
  name: name.min(1),
  maker: name,
  /** Vnější rozměry tabule. */
  lengthMm: size,
  widthMm: size,
  /** Rozteč drátů měřená po délce a po šířce tabule. */
  pitchLMm: size.nullable(),
  pitchWMm: size.nullable(),
  /** Průměr podélných a příčných drátů. */
  wireLMm: z.number().positive().max(100).nullable(),
  wireWMm: z.number().positive().max(100).nullable(),
  /** Konce za krajním drátem na začátku a konci délky a šířky. */
  ends: z.strictObject({ l0: gap, l1: gap, w0: gap, w1: gap }).nullable(),
  kgPerPiece: z.number().positive().max(10_000).nullable(),
  perPack: count.nullable(),
  /** O kolik se tabule zkrátí jedním řezem. */
  cutLossMm: z.number().min(0).max(100),
  /** Odkud údaje jsou. */
  source: z.string().trim().max(500),
  /** Zbytky, které už jsou na skladě. */
  stock: z.array(z.strictObject({ lengthMm: size, widthMm: size, count })).max(100),
};
export const meshSheetSchema = z.strictObject({ id, ...meshSheetFields });

/** Díl tabule. u a v je levý dolní roh v osách vrstvy, sx a sy poloha výřezu v tabuli. */
export const meshPieceSchema = z.strictObject({
  id,
  /** Číslo zdrojové tabule; díly se stejným číslem jsou z jednoho kusu. */
  sheet: count,
  /** Pořadí zbytku ve skladu; null = nová tabule. */
  stock: z.int().min(0).max(100).nullable(),
  sx: z.number().min(0).max(20_000),
  sy: z.number().min(0).max(20_000),
  /** Rozměr dílu po délce a po šířce tabule. */
  l: size,
  w: size,
  u: z.number().finite(),
  v: z.number().finite(),
  /** Délka tabule leží napříč, tedy ve směru v. */
  rotated: z.boolean(),
  /** Ručně umístěný nebo zamčený díl nový návrh nezmění. */
  locked: z.boolean(),
});
export const meshOverlapSchema = z.strictObject({
  /** mesh = počet celých ok, mm = schválená délka. */
  unit: z.enum(['mesh', 'mm']),
  /** edges = mezi hranami tabulí, wires = mezi krajními dráty. */
  rule: z.enum(['edges', 'wires']),
  l: z.number().min(0).max(10_000),
  w: z.number().min(0).max(10_000),
});
export const meshLayerFields = {
  name: name.min(1),
  sheetId: id.nullable(),
  position: z.enum(['bottom', 'top', 'other']),
  /** Krytí k bližšímu vodorovnému líci desky. */
  faceCoverMm: gap.nullable(),
  /** Krytí u okrajů desky a otvorů; null = nezadané a pokládku nejde navrhnout. */
  edgeCoverMm: gap.nullable(),
  /** Natočení délky tabule v půdorysu. */
  angleDeg: z.number().min(-360).max(360),
  allowRotate: z.boolean(),
  allowCuts: z.boolean(),
  overlap: meshOverlapSchema.nullable(),
  minCutMm: size.nullable(),
  /** Nejvíc sítí nad sebou v jednom místě. */
  maxStack: z.int().min(2).max(20).nullable(),
  /** Nejmenší posun styků proti ostatním vrstvám. */
  jointShiftMm: gap.nullable(),
  /** Roh, od kterého se začíná; null = vybere návrh. 0 = vlevo dole, dál proti směru hodin. */
  corner: z.int().min(0).max(3).nullable(),
  /** Část desky, na které vrstva leží; null = celá. */
  extent: polygon.nullable(),
  /** Místa bez této vrstvy. */
  exclusions: z.array(polygon).max(200),
  /** Oblasti, kde smějí být styky; bez nich kdekoli. */
  jointAreas: z.array(polygon).max(100).optional(),
  /** Potvrzený detail napojení na sousední vrstvu sítě. */
  joins: z
    .array(z.strictObject({ layerId: id, note: z.string().trim().min(1).max(500) }))
    .max(50)
    .optional(),
  pieces: z.array(meshPieceSchema).max(5000),
};
export const meshLayerSchema = z.strictObject({ id, ...meshLayerFields });
export type MeshSheet = z.infer<typeof meshSheetSchema>;
export type MeshPiece = z.infer<typeof meshPieceSchema>;
export type MeshOverlap = z.infer<typeof meshOverlapSchema>;
export type MeshLayer = z.infer<typeof meshLayerSchema>;
