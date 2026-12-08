import type { EntityBase } from './entity';
import type { Id, IdGenerator } from './ids';

/** Aktuální verze schématu projektu. Každá změna = nová verze + migrace v @ed/io. */
export const SCHEMA_VERSION = 5;

/** Typ sítě; další hodnoty přidá profil pravidel podle země. */
export type NetworkType = 'TN-C-S' | 'TN-S' | 'TN-C' | 'TT' | 'IT';

export interface Point {
  x: number;
  y: number;
}

/** Podklad podlaží (PDF stránka nebo obrázek). Bajty jsou v podkladech projektu pod assetId. */
export interface Underlay {
  assetId: string;
  kind: 'pdf' | 'image';
  /** Stránka PDF (od 1); u obrázku 1. */
  page: number;
  /** Výřez ve zdrojových jednotkách (px u obrázku, pt u PDF); null = celý zdroj. */
  crop: { x: number; y: number; width: number; height: number } | null;
  /** Kolik mm odpovídá jedné zdrojové jednotce; null = zatím nekalibrováno. */
  mmPerUnit: number | null;
  rotationDeg: number;
  /** Poloha levého horního rohu výřezu v souřadnicích podlaží, mm. */
  offsetMm: Point;
  opacity: number;
  locked: boolean;
  visible: boolean;
}

/** Umístění podlaží vůči projektu (zarovnání podlaží přes dva referenční body). */
export interface FloorPlacement {
  offsetMm: Point;
  rotationDeg: number;
}

export interface Floor extends EntityBase {
  name: string;
  /** Výška podlahy nad ±0, mm. */
  elevationMm: number;
  /** Světlá výška podlaží, mm. */
  clearHeightMm: number;
  underlay: Underlay | null;
  placement: FloorPlacement;
}

/** Stav kontroly návrhu z importu: čeká na kontrolu, nebo ho uživatel přijal. */
export const REVIEW_STATES = ['pending', 'accepted'] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

/** Míra jistoty a důvod u návrhů z importu („obrys stylu Stěna, tloušťka 125 mm“). */
export interface Provenance {
  confidence: number | null;
  reason: string | null;
  /** Kontrola návrhu; null = entita nevznikla návrhem (kreslená ručně). Přijetí nezamyká. */
  review: ReviewState | null;
}

export interface WallNode extends EntityBase {
  floorId: Id;
  x: number;
  y: number;
}

export type WallType = 'exterior' | 'loadBearing' | 'partition' | 'drywall';

export interface WallLayer {
  material: string;
  thicknessMm: number;
}

export interface Wall extends EntityBase, Provenance {
  floorId: Id;
  startNode: Id;
  endNode: Id;
  thicknessMm: number;
  heightMm: number;
  type: WallType;
  /** Vrstvy od vnitřního líce ven; součet = thicknessMm. Prázdné = homogenní stěna. */
  layers: WallLayer[];
}

/**
 * Druh otvoru. frenchDoor = francouzské dveře (dvoukřídlé prosklené), liftSlide = HST
 * (zdvižně-posuvné), tiltSlide = PSK portál (posuvně-sklopný), pocketDoor = interiérové
 * posuvné dveře do stavebního pouzdra ve stěně.
 */
export type OpeningKind =
  'window' | 'door' | 'frenchDoor' | 'pocketDoor' | 'liftSlide' | 'tiltSlide' | 'gate' | 'passage';

/** Dílec posuvné stěny (HST, PSK), počítáno od začátku otvoru ve směru stěny. */
export interface SlidingPanel {
  /** Šířka dílce jako podíl šířky otvoru; součet všech dílců je 1. */
  share: number;
  /** Posuvný dílec: směr posunu k začátku / ke konci stěny. null = fixní dílec. */
  slide: 'start' | 'end' | null;
}

export interface Opening extends EntityBase, Provenance {
  wallId: Id;
  kind: OpeningKind;
  /** Vzdálenost středu otvoru od počátečního uzlu stěny po ose, mm. */
  offsetMm: number;
  widthMm: number;
  heightMm: number;
  sillMm: number;
  /**
   * Dveře: strana závěsu a strana otevírání vůči ose stěny (left = vlevo při pohledu od startu).
   * Dveře do pouzdra: `hinge` je strana, na které je pouzdro (křídlo do něj zajíždí); `side` se nepoužije.
   * HST a PSK: `side` je strana stěny s posuvnou rovinou (fixní dílce jsou na druhé); `hinge` se nepoužije.
   */
  swing: { hinge: 'start' | 'end'; side: 'left' | 'right' } | null;
  /** Dělení posuvné stěny na dílce (jen HST a PSK, jinak null). */
  panels: SlidingPanel[] | null;
  /** Kód z výpisu prvků (d.02, o.03, v.01). */
  code: string | null;
  /** Kód žaluzie / rolety (r.02). */
  blindCode: string | null;
}

export type RoomType =
  | 'room'
  | 'living-kitchen'
  | 'kitchen'
  | 'bedroom'
  | 'bathroom'
  | 'wc'
  | 'hall'
  | 'storage'
  | 'technical'
  | 'garage'
  | 'outdoor'
  | 'other';

export type RoomBoundary =
  /** Polygon se dopočítá ze stěn: oblast, která obsahuje bod seed. */
  { kind: 'auto'; seed: Point } | { kind: 'manual'; polygon: Point[] };

export interface Room extends EntityBase, Provenance {
  floorId: Id;
  boundary: RoomBoundary;
  number: string;
  name: string;
  type: RoomType;
  clearHeightMm: number;
  /** Plocha z tabulky místností výkresu (pro porovnání), m². */
  areaTableM2: number | null;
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
  /** Entity půdorysu jsou ploché mapy podle ID s odkazem na podlaží (stabilní patche, synchronizace). */
  wallNodes: Record<Id, WallNode>;
  walls: Record<Id, Wall>;
  openings: Record<Id, Opening>;
  rooms: Record<Id, Room>;
  /** Kopie importních profilů použitých v projektu, aby šel import opakovat jinde (M1b Q3). */
  importProfiles: ImportProfile[];
}

/** Třída stylu čar výkresu při importu (SPEC Modul 1, krok 3). */
export const IMPORT_STYLE_CLASSES = [
  'wall',
  'opening',
  'dimension',
  'hatch',
  'furniture',
  'ignore',
] as const;
export type ImportStyleClass = (typeof IMPORT_STYLE_CLASSES)[number];

export interface ImportStyleRule {
  /** Stylový klíč: tloušťka (0,01 pt) | obrys | výplň | čárkování | vrstva. */
  key: string;
  class: ImportStyleClass;
}

/** Importní profil: třídění stylů a skladby stěn pro výkresy jednoho projektanta / programu. */
export interface ImportProfile {
  id: string;
  name: string;
  /** Program, ze kterého výkres pochází (z metadat PDF), pro nabídnutí profilu. */
  generator?: string;
  styleRules: ImportStyleRule[];
  /** Skladby tlouštěk stěn, na které se přichytí změřená tloušťka (mm). */
  wallThicknessesMm: number[];
  /** Měřítko, když ho výkres v textu nemá. */
  scaleHint?: number;
  /** Slovník hlaviček tabulky místností (jiný CAD program, jiný jazyk); bez něj výchozí. */
  roomTableHeaders?: { number: string[]; name: string[]; height: string[]; area: string[] };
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
    wallNodes: {},
    walls: {},
    openings: {},
    rooms: {},
    importProfiles: [],
  };
}
