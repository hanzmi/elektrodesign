import { z } from 'zod';
import { type Id, isId } from './ids';

/**
 * Podklady pro ochrany a podmínky odpojení. Údaje o síti, měření a doklady výrobce zadává
 * uživatel; co chybí, je null a kontrola skončí jako „nelze posoudit“.
 */

/** Původ údaje o síti. `estimate` = neověřený odhad, kladný výsledek nedoloží. */
export const VALUE_BASES = ['measured', 'calculated', 'documented', 'estimate'] as const;
export type ValueBasis = (typeof VALUE_BASES)[number];

const source = z.string().trim().min(1).max(300);
const supplyValue = z.strictObject({
  value: z.number().positive().max(1000),
  basis: z.enum(VALUE_BASES),
  source: source.nullable(),
});
export interface SupplyValue {
  value: number;
  basis: ValueBasis;
  source: string | null;
}

export const protectionSettingsSchema = z.strictObject({
  /** Impedance smyčky L–PE v hlavním rozvaděči, Ω. */
  loopOhm: supplyValue.nullable(),
  /** Největší předpokládaný zkratový proud v hlavním rozvaděči, kA. */
  shortCircuitKa: supplyValue.nullable(),
});
/** Rozhraní, ne odvozený typ: profese v @ed/electrical podle toho odliší nastavení od map entit. */
export interface ProtectionSettings {
  loopOhm: SupplyValue | null;
  shortCircuitKa: SupplyValue | null;
}
export const DEFAULT_PROTECTION: ProtectionSettings = { loopOhm: null, shortCircuitKa: null };
export const protectionSettingsPatch = protectionSettingsSchema.partial();
export type ProtectionSettingsPatch = z.infer<typeof protectionSettingsPatch>;

export const SPD_TYPES = ['T1', 'T1+T2', 'T2', 'T2+T3', 'T3'] as const;
export type SpdType = (typeof SPD_TYPES)[number];

const positive = z.number().positive().max(100_000);
/** Předřazený přístroj, nebo `main` = hlavní jistič před elektroměrem. */
const upstreamId = z.union([z.literal('main'), z.string().refine((v): v is Id => isId(v))]);

const shape = {
  /** Doklad k vypínací schopnosti; platí jen pro hodnotu, ke které byl zadaný. */
  breaking: z.strictObject({ ka: positive, source }),
  /** Impedance smyčky naměřená na konci obvodu, Ω. */
  measuredLoop: z.strictObject({ ohm: positive, source }),
  /** Selektivita a záložní ochrana s předřazeným přístrojem podle tabulek výrobce. */
  upstream: z.strictObject({
    id: upstreamId,
    /** Selektivní do proudu, kA; null = úplná selektivita. */
    selectiveToKa: positive.nullable(),
    /** Vypínací schopnost v kombinaci s předřazeným přístrojem, kA. */
    backupKa: positive.nullable(),
    source,
  }),
  /** Údaje SPD od výrobce a skutečné předjištění. */
  spd: z.strictObject({
    type: z.enum(SPD_TYPES),
    /** Největší dovolené předjištění, A. */
    maxFuseA: positive.nullable(),
    /** Zkratová odolnost ISCCR, kA. */
    isccrKa: positive.nullable(),
    /** Vlastní předjištění SPD, A; null = jen jištění přívodu rozvaděče. */
    fuseA: positive.nullable(),
    source: source.nullable(),
  }),
  /** Koordinace s předřazeným SPD podle výrobce. */
  spdUpstream: z.strictObject({
    id: z.string().refine((v): v is Id => isId(v)),
    coordinated: z.boolean(),
    source,
  }),
};
/** Doklad platí pro přístroje, jaké byly při zadání; po jejich změně je třeba ho ověřit znovu. */
const pair = { pair: z.string().max(400) };
export const deviceProtectionSchema = z.strictObject({
  breaking: shape.breaking.optional(),
  measuredLoop: shape.measuredLoop.optional(),
  upstream: shape.upstream.extend(pair).optional(),
  spd: shape.spd.optional(),
  spdUpstream: shape.spdUpstream.extend(pair).optional(),
});
export type DeviceProtection = z.infer<typeof deviceProtectionSchema>;

/** Změna údajů přístroje: zadaný klíč nahradí celou hodnotu, null ji smaže. */
export const deviceProtectionPatch = z.strictObject({
  breaking: shape.breaking.nullable().optional(),
  measuredLoop: shape.measuredLoop.nullable().optional(),
  upstream: shape.upstream.nullable().optional(),
  spd: shape.spd.nullable().optional(),
  spdUpstream: shape.spdUpstream.nullable().optional(),
});
export type DeviceProtectionPatch = z.infer<typeof deviceProtectionPatch>;
