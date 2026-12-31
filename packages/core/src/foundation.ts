import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';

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
const stripFields = {
  name: name.min(1),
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
};
export const foundationStripSchema = z.strictObject({ id, ...stripFields });
export const foundationSlabSchema = z.strictObject({
  thicknessMm: mm,
  /** Přesah přes vnější líc stěn; záporný = deska končí uvnitř. */
  overhangMm: z.number().min(-2000).max(5000),
  concrete: name,
  /** Označení sítě; prázdné = deska bez sítě. */
  mesh: name,
  meshLayers: z.int().min(1).max(4),
});
export const foundationSchema = z.strictObject({
  strips: z.array(foundationStripSchema).max(500),
  slab: foundationSlabSchema.nullable(),
  /** Vrstvy pod deskou shora dolů. */
  layers: z.array(z.strictObject({ name: name.min(1), thicknessMm: mm })).max(20),
  /** Úroveň, ze které se kope; null = výkop se nepočítá. */
  groundMm: level.nullable(),
});
export type FoundationBlocks = z.infer<typeof foundationBlocksSchema>;
export type FoundationStrip = z.infer<typeof foundationStripSchema>;
export type FoundationSlab = z.infer<typeof foundationSlabSchema>;
export type Foundation = z.infer<typeof foundationSchema>;

const empty = (): Foundation => ({ strips: [], slab: null, layers: [], groundMm: null });

const saveInput = z.strictObject({
  id: id.optional(),
  ...z.strictObject(stripFields).partial().shape,
});
/** Založí pas, nebo změní poslaná pole existujícího pasu. */
export const saveFoundationStrip = defineCommand<z.infer<typeof saveInput>>(
  'foundation.saveStrip',
  (draft, payload, ctx) => {
    const { id: stripId, ...changes } = payload;
    const strips = draft.foundation?.strips ?? [];
    const old = strips.find((s) => s.id === stripId);
    if (stripId && !old) throw new CommandError('Základový pas neexistuje.');
    const parsed = foundationStripSchema.safeParse({
      topMm: null,
      concrete: '',
      blocks: null,
      rebarKgPerM: null,
      ...old,
      ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)),
      id: old?.id ?? ctx.ids.next(),
    });
    if (!parsed.success) throw new CommandError('Zkontrolujte název, rozměry a stěny pasu.');
    const next = { ...parsed.data, wallIds: [...new Set(parsed.data.wallIds)] };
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
    if (!f.strips.length && !f.slab && !f.layers.length && f.groundMm === null)
      delete draft.foundation;
  },
  z.strictObject({ id }),
);

const setInput = foundationSchema.omit({ strips: true }).partial();
/** Nastaví desku, vrstvy pod ní nebo úroveň výkopu. Mění jen poslaná pole. */
export const setFoundation = defineCommand<z.infer<typeof setInput>>(
  'foundation.set',
  (draft, payload) => {
    const parsed = setInput.safeParse(payload);
    if (!parsed.success) throw new CommandError('Zkontrolujte rozměry desky a vrstev.');
    const next = {
      ...(draft.foundation ?? empty()),
      ...Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined)),
    } as Foundation;
    if (!next.strips.length && !next.slab && !next.layers.length && next.groundMm === null)
      delete draft.foundation;
    else draft.foundation = next;
  },
  setInput,
);
