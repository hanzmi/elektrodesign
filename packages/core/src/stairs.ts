import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';

/** Schodiště mezi podlažími. Rozměry zadává uživatel, aplikace je neposuzuje. */
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const name = z.string().trim().max(120);
const mm = z.number().positive().max(20_000);

/** straight = přímé, quarter = lomené o 90°, half = dvouramenné s otočením o 180°. */
export const STAIR_SHAPES = ['straight', 'quarter', 'half'] as const;
export type StairShape = (typeof STAIR_SHAPES)[number];

const fields = {
  name: name.min(1),
  floorId: id,
  /** Střed hrany prvního stupně. */
  x: z.number(),
  y: z.number(),
  /** Směr výstupu ve výkresu: 0 = vpravo, 90 = dolů. */
  rotationDeg: z.number().min(0).lt(360),
  shape: z.enum(STAIR_SHAPES),
  turn: z.enum(['left', 'right']),
  /** Počet výšek v jednotlivých ramenech. */
  flights: z.array(z.int().min(2).max(40)).min(1).max(3),
  widthMm: mm,
  treadMm: mm,
  /** Hloubka podesty; null = šířka ramene. U lomeného schodiště se nepoužije. */
  landingMm: mm.nullable(),
  /** Zrcadlo mezi rameny otočenými o 180°. */
  gapMm: z.number().min(0).max(10_000),
  /** Výška schodiště; null = do nejbližšího vyššího podlaží. */
  riseMm: mm.nullable(),
  slab: z.strictObject({ thicknessMm: mm, concrete: name }).nullable(),
  /** Názvy materiálů pro výkaz; prázdné se nepočítají. */
  tread: name,
  riser: name,
  railing: name,
  railingSides: z.int().min(1).max(2),
};
export const stairSchema = z.strictObject({ id, ...fields });
export type Stair = z.infer<typeof stairSchema>;

const saveInput = z.strictObject({ id: id.optional(), ...z.strictObject(fields).partial().shape });
/** Založí schodiště, nebo změní poslaná pole existujícího. */
export const saveStair = defineCommand<z.infer<typeof saveInput>>(
  'stair.save',
  (draft, payload, ctx) => {
    const { id: stairId, ...changes } = payload;
    const stairs = draft.stairs ?? [];
    const old = stairs.find((s) => s.id === stairId);
    if (stairId && !old) throw new CommandError('Schodiště neexistuje.');
    const parsed = stairSchema.safeParse({
      rotationDeg: 0,
      shape: 'straight',
      turn: 'right',
      landingMm: null,
      gapMm: 0,
      riseMm: null,
      slab: null,
      tread: '',
      riser: '',
      railing: '',
      railingSides: 1,
      ...old,
      ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
      id: old?.id ?? ctx.ids.next(),
    });
    if (!parsed.success) throw new CommandError('Zkontrolujte rozměry a počet stupňů schodiště.');
    const next = parsed.data;
    if (changes.floorId && !draft.floors[next.floorId])
      throw new CommandError('Podlaží neexistuje.');
    if (next.shape === 'half' && next.flights.length !== 2)
      throw new CommandError('Schodiště otočené o 180° má dvě ramena.');
    draft.stairs = old ? stairs.map((s) => (s.id === old.id ? next : s)) : [...stairs, next];
  },
  saveInput,
);

export const removeStair = defineCommand<{ id: Id }>(
  'stair.remove',
  (draft, payload) => {
    if (!draft.stairs?.some((s) => s.id === payload.id))
      throw new CommandError('Schodiště neexistuje.');
    draft.stairs = draft.stairs.filter((s) => s.id !== payload.id);
    if (!draft.stairs.length) delete draft.stairs;
  },
  z.strictObject({ id }),
);
