import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';

/**
 * Střecha z částí nad obrysem stěn. Sklon, skladbu a průřezy zadává uživatel z projektu, nic se
 * nepředvyplňuje. Výšky jsou v mm nad ±0.
 */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const name = z.string().trim().max(120);
const mm = z.number().positive().max(100_000);
const overhang = z.number().min(0).max(5000);

export const ROOF_KINDS = ['flat', 'shed', 'gable', 'hip'] as const;
export type RoofKind = (typeof ROOF_KINDS)[number];
/** Výměry s volitelným názvem materiálu; bez názvu se do výkazu nepočítají. */
export const ROOF_EDGES = ['eave', 'verge', 'ridge', 'hip', 'valley', 'gable'] as const;
export type RoofEdge = (typeof ROOF_EDGES)[number];

const fields = {
  name: name.min(1),
  floorId: id,
  /** Půdorys po vnějším líci stěn. */
  outline: z
    .array(z.strictObject({ x: z.number(), y: z.number() }))
    .min(3)
    .max(200),
  kind: z.enum(ROOF_KINDS),
  /** Strana půdorysu s okapem; u sedlové je hřeben rovnoběžný s ní. */
  eaveSide: z.int().min(0).max(199),
  /** null = nezadaný sklon a plocha se nepočítá; u ploché střechy se nepoužije. */
  pitchDeg: z.number().positive().max(80).nullable(),
  eaveMm: overhang,
  vergeMm: overhang,
  /** Spodek střechy u vnějšího líce stěny; null = horní hrana nejvyšší stěny podlaží. */
  baseMm: z.number().min(-50_000).max(100_000).nullable(),
  /** Skladba shora dolů. */
  layers: z
    .array(
      z.strictObject({
        name: name.min(1),
        thicknessMm: mm,
        /** Mezi krokvemi: tloušťka se nepřičítá ke krokvím. */
        between: z.literal(true).optional(),
      }),
    )
    .max(20),
  rafters: z.strictObject({ widthMm: mm, heightMm: mm, spacingMm: mm }).nullable(),
  timbers: z
    .array(
      z.strictObject({
        name: name.min(1),
        widthMm: mm,
        heightMm: mm,
        lengthMm: mm,
        count: z.int().min(1).max(10_000),
      }),
    )
    .max(100),
  windows: z
    .array(
      z.strictObject({
        name: name.min(1),
        widthMm: mm,
        heightMm: mm,
        count: z.int().min(1).max(1000),
      }),
    )
    .max(50),
  edges: z.partialRecord(z.enum(ROOF_EDGES), name.min(1)),
};
export const roofSchema = z.strictObject({
  id,
  ...fields,
  /** Skladba, ze které vrstvy jsou; ruční úprava vrstev vazbu zruší. */
  constructionId: z.string().min(1).max(80).optional(),
});
export type Roof = z.infer<typeof roofSchema>;

const saveInput = z.strictObject({ id: id.optional(), ...z.strictObject(fields).partial().shape });
/** Založí část střechy, nebo změní poslaná pole existující části. */
export const saveRoof = defineCommand<z.infer<typeof saveInput>>(
  'roof.save',
  (draft, payload, ctx) => {
    const { id: roofId, ...changes } = payload;
    const roofs = draft.roofs ?? [];
    const old = roofs.find((r) => r.id === roofId);
    if (roofId && !old) throw new CommandError('Část střechy neexistuje.');
    const parsed = roofSchema.safeParse({
      eaveSide: 0,
      pitchDeg: null,
      eaveMm: 0,
      vergeMm: 0,
      baseMm: null,
      layers: [],
      rafters: null,
      timbers: [],
      windows: [],
      edges: {},
      ...old,
      ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
      id: old?.id ?? ctx.ids.next(),
    });
    if (!parsed.success) throw new CommandError('Zkontrolujte tvar, sklon a rozměry střechy.');
    const next = parsed.data;
    if (changes.layers) delete next.constructionId;
    if (changes.floorId && !draft.floors[next.floorId])
      throw new CommandError('Podlaží neexistuje.');
    if (next.eaveSide >= next.outline.length) next.eaveSide = 0;
    draft.roofs = old ? roofs.map((r) => (r.id === old.id ? next : r)) : [...roofs, next];
  },
  saveInput,
);

export const removeRoof = defineCommand<{ id: Id }>(
  'roof.remove',
  (draft, payload) => {
    if (!draft.roofs?.some((r) => r.id === payload.id))
      throw new CommandError('Část střechy neexistuje.');
    draft.roofs = draft.roofs.filter((r) => r.id !== payload.id);
    if (!draft.roofs.length) delete draft.roofs;
  },
  z.strictObject({ id }),
);
