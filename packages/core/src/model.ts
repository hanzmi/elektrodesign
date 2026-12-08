import type { EntityBase } from './entity';
import type { Id, IdGenerator } from './ids';

/** Aktuální verze schématu projektu. Každá změna = nová verze + migrace v @ed/io. */
export const SCHEMA_VERSION = 1;

/** Typ sítě; další hodnoty přidá profil pravidel podle země. */
export type NetworkType = 'TN-C-S' | 'TN-S' | 'TN-C' | 'TT' | 'IT';

export interface Floor extends EntityBase {
  name: string;
  /** Výška podlahy nad ±0, mm. */
  elevationMm: number;
  /** Světlá výška podlaží, mm. */
  clearHeightMm: number;
}

/**
 * Projekt. Kolekce entit jsou mapy podle ID (stabilní patche, příprava na synchronizaci),
 * pořadí drží samostatné pole ID.
 */
export interface Project {
  readonly id: Id;
  schemaVersion: number;
  name: string;
  /** Identifikátor profilu pravidel, např. CZ-2026-12. */
  rulesProfile: string;
  network: NetworkType;
  /** Jmenovité napětí fáze proti zemi, V. */
  voltageV: number;
  /** Hlavní jistič před elektroměrem, A; null = zatím nezadáno. */
  mainBreakerA: number | null;
  floors: Record<Id, Floor>;
  floorOrder: Id[];
}

export interface NewProjectOptions {
  name: string;
  rulesProfile?: string;
  network?: NetworkType;
  voltageV?: number;
}

export function createProject(options: NewProjectOptions, ids: IdGenerator): Project {
  return {
    id: ids.next(),
    schemaVersion: SCHEMA_VERSION,
    name: options.name,
    rulesProfile: options.rulesProfile ?? 'CZ-2026-12',
    network: options.network ?? 'TN-C-S',
    voltageV: options.voltageV ?? 230,
    mainBreakerA: null,
    floors: {},
    floorOrder: [],
  };
}
