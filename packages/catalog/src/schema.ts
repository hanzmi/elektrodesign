import { z } from 'zod';

/** Katalogová položka – základ; elektrické, KNX a portové atributy doplní M2. */
export const catalogItemSchema = z.object({
  code: z.string().min(1),
  category: z.string().min(1),
  manufacturer: z.string().min(1),
  series: z.string().optional(),
  name: z.string().min(1),
  orderCode: z.string().optional(),
  mounting: z.enum(['wall', 'ceiling', 'floor', 'din']),
  defaultHeightMm: z.number().nullable(),
});

export type CatalogItem = z.infer<typeof catalogItemSchema>;
