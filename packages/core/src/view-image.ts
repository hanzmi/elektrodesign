import { z } from 'zod';

/** Kvalitní obrázek z pohledu. Není to výpočet osvětlení, expozice mění jen obraz. */
export const viewImageSchema = z.strictObject({
  /** Absolutní okamžik pro Slunce a oblohu. */
  at: z.iso.datetime(),
  width: z.int().min(64).max(4096),
  height: z.int().min(64).max(4096),
  /** Počet paprsků na bod. */
  samples: z.int().min(1).max(4096),
  bounces: z.int().min(0).max(8),
  denoise: z.boolean(),
  /** Navržená svítidla svítí naplno. */
  lights: z.boolean(),
  /** Expoziční hodnota při ISO 100; null = podle jasu obrazu. */
  ev: z.number().min(-8).max(20).nullable(),
});
export type ViewImage = z.infer<typeof viewImageSchema>;
