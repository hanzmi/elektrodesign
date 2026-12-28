import { z } from 'zod';

/**
 * Podklady bilance příkonů. Součinitele soudobosti zadává uživatel podle svého zdroje, výchozí
 * nejsou. Chybějící součinitel se nedosazuje, počítá se plný příkon (horní mez) a výsledek to uvede.
 */
export const LOAD_GROUPS = ['lighting', 'socket', 'fixed', 'blind', 'threePhase'] as const;
export type LoadGroup = (typeof LOAD_GROUPS)[number];

export const demandFactorSchema = z.number().min(0).max(1);
export const loadSettingsSchema = z.strictObject({
  /** Soudobost podle druhu spotřeby. */
  demand: z.partialRecord(z.enum(LOAD_GROUPS), demandFactorSchema),
  /** Rezerva hlavního jističe nad výpočtový proud, %. */
  reservePct: z.number().min(0).max(100).nullable(),
  /** Odkud součinitele jsou. */
  source: z.string().trim().max(300).nullable(),
});
export interface LoadSettings {
  demand: Partial<Record<LoadGroup, number>>;
  reservePct: number | null;
  source: string | null;
}
export const DEFAULT_LOAD_SETTINGS: LoadSettings = { demand: {}, reservePct: null, source: null };
export const loadSettingsPatch = loadSettingsSchema.partial();
export type LoadSettingsPatch = z.infer<typeof loadSettingsPatch>;
