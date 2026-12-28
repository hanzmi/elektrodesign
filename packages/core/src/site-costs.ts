import { z } from 'zod';
import { CommandError, defineCommand } from './command';
import { type Id, isId } from './ids';

/** Výdaje mimo faktury a ocenění vlastní práce. Částky jsou v haléřích, s DPH jako u faktur. */
export const SITE_COST_KINDS = ['labour', 'rental', 'transport', 'material', 'other'] as const;
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const cents = z.int().positive().max(1e12);
const data = z.strictObject({
  date: z.iso.date(),
  kind: z.enum(SITE_COST_KINDS),
  name: z.string().trim().min(1).max(300),
  cents,
  /** Výdaj z faktury: jen druh nákladu, do součtu se počítá faktura. */
  invoiceId: id.nullable(),
});
export const siteCostsSchema = z.strictObject({
  /** Ocenění hodiny vlastní práce; nezadané = hodiny se neoceňují. */
  ownRateCents: cents.optional(),
  items: z.array(data.extend({ id })),
});
export type SiteCosts = z.infer<typeof siteCostsSchema>;
export type SiteCost = SiteCosts['items'][number];
export type SiteCostInput = z.infer<typeof data> & { id?: Id | undefined };

const inputSchema = data.extend({ id: id.optional() });
export const saveSiteCost = defineCommand<SiteCostInput>(
  'site.saveCost',
  (draft, input, ctx) => {
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) throw new CommandError('Neplatný výdaj');
    const v = parsed.data;
    const costs = (draft.siteCosts ??= { items: [] });
    if (v.invoiceId) {
      const bill = draft.invoices?.find((i) => i.id === v.invoiceId);
      const rest = costs.items
        .filter((c) => c.invoiceId === v.invoiceId && c.id !== v.id)
        .reduce((n, c) => n + c.cents, 0);
      if (!bill || rest + v.cents > bill.amount)
        throw new CommandError('Výdaje z faktury přesahují její částku');
    }
    const next: SiteCost = { ...v, id: v.id ?? ctx.ids.next() };
    if (!v.id) costs.items.push(next);
    else {
      const index = costs.items.findIndex((c) => c.id === v.id);
      if (index < 0) throw new CommandError('Výdaj nenalezen');
      costs.items[index] = next;
    }
  },
  inputSchema,
);
export const removeSiteCost = defineCommand<{ id: Id }>(
  'site.removeCost',
  (draft, { id }) => {
    if (draft.siteCosts) draft.siteCosts.items = draft.siteCosts.items.filter((c) => c.id !== id);
  },
  z.strictObject({ id }),
);
export const setOwnRate = defineCommand<{ cents: number | null }>(
  'site.setOwnRate',
  (draft, { cents: rate }) => {
    if (rate !== null && !cents.safeParse(rate).success)
      throw new CommandError('Neplatná sazba vlastní práce');
    const costs = (draft.siteCosts ??= { items: [] });
    if (rate === null) delete costs.ownRateCents;
    else costs.ownRateCents = rate;
  },
  z.strictObject({ cents: cents.nullable() }),
);
