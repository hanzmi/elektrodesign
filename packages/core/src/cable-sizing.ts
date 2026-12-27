import { z } from 'zod';
import { ROUTE_LAYINGS, type RouteLaying } from './model';

/**
 * Podklady pro dimenzování kabelů. Tabulky a součinitele opisuje uživatel z normy nebo z podkladů
 * výrobce a uvede zdroj. Co chybí, je null nebo prázdné a kontrola se neprovede.
 */
export const CONDUCTOR_MATERIALS = ['Cu', 'Al'] as const;
export type ConductorMaterial = (typeof CONDUCTOR_MATERIALS)[number];
export const CABLE_INSULATIONS = ['PVC', 'XLPE'] as const;
export type CableInsulation = (typeof CABLE_INSULATIONS)[number];

const factor = z.number().positive().max(2);
const method = z.string().trim().min(1).max(20);

const ampacityRow = z.strictObject({
  /** Označení referenčního způsobu uložení z použité tabulky. */
  method,
  material: z.enum(CONDUCTOR_MATERIALS),
  insulation: z.enum(CABLE_INSULATIONS),
  loadedCores: z.int().min(2).max(10),
  sectionMm2: z.number().positive(),
  izA: z.number().positive(),
});
export type AmpacityRow = z.infer<typeof ampacityRow>;
const groupingRow = z.strictObject({ circuits: z.int().min(2).max(100), factor });

export const cableSizingSchema = z.strictObject({
  /** Účiník zátěže; bez něj se z příkonu nepočítá proud. */
  powerFactor: z.number().positive().max(1).nullable(),
  /** Vlastní konduktivita S·m/mm² (např. pro provozní teplotu); null = hodnota z ČSN 33 2130. */
  conductivity: z.strictObject({
    Cu: z.number().positive().max(65).nullable(),
    Al: z.number().positive().max(40).nullable(),
  }),
  /** Neznámý příkon: nepočítat, nebo dosadit jmenovitý proud jističe na konci obvodu. */
  unknownLoad: z.enum(['none', 'breaker']),
  /** Způsob uložení podle tabulky pro každé vedení v projektu. */
  methods: z.partialRecord(z.enum(ROUTE_LAYINGS), method),
  /** Dovolené proudy z tabulky. */
  ampacity: z.array(ampacityRow).max(1000),
  /** Teplota okolí a její součinitel pro izolaci. */
  temperature: z.strictObject({
    ambientC: z.number().min(-40).max(90).nullable(),
    PVC: factor.nullable(),
    XLPE: factor.nullable(),
  }),
  /** Součinitel seskupení podle počtu obvodů; jeden obvod má 1. */
  grouping: z.array(groupingRow).max(100),
  /** Kolik obvodů vede souběžně mimo nakreslené trasy; null = neznámé. */
  offRouteCircuits: z.int().min(1).max(100).nullable(),
  /** Odkud tabulky a součinitele jsou (norma, edice, tabulka). */
  source: z.string().trim().max(300).nullable(),
});
/** Rozhraní, ne odvozený typ: profese v @ed/electrical podle toho odliší nastavení od map entit. */
export interface CableSizingSettings {
  powerFactor: number | null;
  conductivity: Record<ConductorMaterial, number | null>;
  unknownLoad: 'none' | 'breaker';
  methods: Partial<Record<RouteLaying, string>>;
  ampacity: AmpacityRow[];
  temperature: { ambientC: number | null; PVC: number | null; XLPE: number | null };
  grouping: { circuits: number; factor: number }[];
  offRouteCircuits: number | null;
  source: string | null;
}
/** Změna nastavení: zadané klíče nahradí celou svou hodnotu. */
export const cableSizingPatch = cableSizingSchema.partial();
export type CableSizingPatch = z.infer<typeof cableSizingPatch>;

export const DEFAULT_CABLE_SIZING: CableSizingSettings = {
  powerFactor: null,
  conductivity: { Cu: null, Al: null },
  unknownLoad: 'none',
  methods: {},
  ampacity: [],
  temperature: { ambientC: null, PVC: null, XLPE: null },
  grouping: [],
  offRouteCircuits: null,
  source: null,
};
