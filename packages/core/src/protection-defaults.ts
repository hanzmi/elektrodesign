import { z } from 'zod';

/**
 * Výchozí jištění pro návrh zapojení. Hodnoty potvrzuje uživatel a nejsou to údaje z normy;
 * dokud nejsou uložené, návrh jističe nevyplní a chrániče ani přepěťovou ochranu nepřidá.
 */
export const PROTECTION_GROUPS = ['socket', 'lighting', 'blind', 'fixed', 'threePhase'] as const;
export type ProtectionGroup = (typeof PROTECTION_GROUPS)[number];
export const BREAKER_CURVES = ['B', 'C', 'D'] as const;
export type BreakerCurve = (typeof BREAKER_CURVES)[number];
export const RCD_TYPES = ['AC', 'A', 'F', 'B'] as const;
export type RcdType = (typeof RCD_TYPES)[number];

export const protectionDefaultsSchema = z.strictObject({
  /** Jistič podle druhu obvodu; null = návrh hodnotu nevyplní. */
  breakers: z.strictObject(
    Object.fromEntries(
      PROTECTION_GROUPS.map((g) => [
        g,
        z
          .strictObject({
            ratedCurrentA: z.number().positive().max(125),
            characteristic: z.enum(BREAKER_CURVES),
          })
          .nullable(),
      ]),
    ) as Record<
      ProtectionGroup,
      z.ZodNullable<
        z.ZodObject<
          { ratedCurrentA: z.ZodNumber; characteristic: z.ZodEnum<{ B: 'B'; C: 'C'; D: 'D' }> },
          z.core.$strict
        >
      >
    >,
  ),
  /** Společný chránič; null = návrh chrániče nepřidává. */
  rcd: z
    .strictObject({
      ratedCurrentA: z.number().positive().max(125),
      residualMa: z.number().positive().max(1000),
      type: z.enum(RCD_TYPES),
      /** Nejvyšší počet jističů pod jedním chráničem. */
      maxCircuits: z.int().min(1).max(50),
      /** Další druhy obvodů pod chráničem; zásuvky jsou pod ním vždy. */
      groups: z.array(z.enum(PROTECTION_GROUPS)).max(PROTECTION_GROUPS.length),
    })
    .nullable(),
  /** Doplnit přepěťovou ochranu do hlavního rozvaděče. */
  spd: z.boolean(),
});

/** Rozhraní, ne odvozený typ: profese v @ed/electrical podle toho odliší nastavení od map entit. */
export interface ProtectionDefaults {
  breakers: Record<ProtectionGroup, { ratedCurrentA: number; characteristic: BreakerCurve } | null>;
  rcd: {
    ratedCurrentA: number;
    residualMa: number;
    type: RcdType;
    maxCircuits: number;
    groups: ProtectionGroup[];
  } | null;
  spd: boolean;
}

/**
 * Předvyplnění formuláře: časté hodnoty z bytových rozvaděčů, ne hodnoty z normy. Nikde se
 * nepoužijí, dokud je uživatel nepotvrdí.
 */
export const SUGGESTED_PROTECTION: ProtectionDefaults = {
  breakers: {
    socket: { ratedCurrentA: 16, characteristic: 'B' },
    lighting: { ratedCurrentA: 10, characteristic: 'B' },
    blind: { ratedCurrentA: 10, characteristic: 'B' },
    fixed: { ratedCurrentA: 16, characteristic: 'B' },
    threePhase: { ratedCurrentA: 16, characteristic: 'B' },
  },
  rcd: {
    ratedCurrentA: 40,
    residualMa: 30,
    type: 'A',
    maxCircuits: 6,
    groups: ['socket', 'lighting', 'blind', 'fixed', 'threePhase'],
  },
  spd: true,
};
