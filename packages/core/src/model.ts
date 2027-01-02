import type { Inspection } from './inspections';
import type { Contact } from './contacts';
import type { Contract } from './contracts';
import type { Defect } from './defects';
import type { Care, Meter } from './house-care';
import type { EnergySettings } from './energy';
import type { Earthwork } from './earthwork';
import type { Pipework } from './pipework';
import type { IfcModel } from './ifc-model';
import type { VisualSettings } from './visual';
import type { DrawingSet } from './drawing-set';
import type { Georef, Plot } from './plot';
import type { Radon } from './radon';
import type { Foundation } from './foundation';
import type { Roof } from './roof';
import type { Construction, SurfaceBuildUp, WallBuildUp } from './construction';
import type { Stair } from './stairs';
import type { Tender } from './tenders';
import type { DiaryEntry, Site } from './site';
import type { SiteCosts } from './site-costs';
import type { SiteStage } from './site-stages';
import type { BuildPlan } from './build-plan';
import { PANEL_DEVICE_KINDS, ACTUATOR_CHANNEL_TYPES } from './product-kinds';
export { PANEL_DEVICE_KINDS, ACTUATOR_CHANNEL_TYPES };
import type { CableSizingOverrides } from './cable-sizing';
import type { EntityBase } from './entity';
import type { Id, IdGenerator } from './ids';
import type { GaRole, KnxScheme } from './knx';
import type { CentralRole, SceneRole } from './knx-functions';
import type { LoadSettings } from './load-settings';
import type { DeviceProtection, ProtectionSettings } from './protection';
import type { ProtectionDefaults } from './protection-defaults';
import type { SocketLoadType } from './socket-load';

/** Aktuální verze schématu projektu. Každá změna = nová verze + migrace v @ed/io. */
export const SCHEMA_VERSION = 94;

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

export interface ConduitLayer {
  thicknessMm: number;
  depthMm: number;
}
export interface Floor extends EntityBase {
  /** Skladby podlahy a stropu společné podlaží. */
  constructions?: SurfaceBuildUp;
  conduitLayers?: { floor: ConduitLayer; ceiling: ConduitLayer };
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

/** Rozměry zdiva v mm. Kladné korekce prodlužují stěnu za osu. */
export interface Masonry {
  name: string;
  length: number;
  height: number;
  depth: number;
  bed: number;
  baseJoint?: number | undefined;
  joint: number;
  ringRow?: number | undefined;
  lintelSizes?: Record<string, { length: number; height: number }> | undefined;
  lintelHeight?: number | undefined;
  bearing?: number | undefined;
  minBond?: number | undefined;
  balanceEnds?: boolean | undefined;
  shift: number;
  leftJoin?: 'butt' | 'bond' | undefined;
  rightJoin?: 'butt' | 'bond' | undefined;
  left: number;
  right: number;
  base: number;
  top: number;
  reverse: boolean;
}
export interface Wall extends EntityBase, Provenance {
  masonry?: Masonry;
  horizontalDepthMm?: Partial<Record<WallSide, number>>;
  floorId: Id;
  startNode: Id;
  endNode: Id;
  thicknessMm: number;
  heightMm: number;
  type: WallType;
  /** Vrstvy od vnitřního líce ven; součet = thicknessMm. Prázdné = homogenní stěna. */
  layers: WallLayer[];
  /** Skladby, ze kterých vrstvy jsou; ruční úprava vrstev vazbu zruší. */
  buildUp?: WallBuildUp;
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
  floorRoomId?: Id | null;
  /** Jmenovité rozměry jednokřídlých dveří. widthMm a heightMm určují stavební otvor. */
  doorSize?: { widthMm: number; heightMm: number } | null | undefined;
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

/** Předpoklady výpočtu osvětlení místnosti, %. Chybějící se berou z výchozích. */
export interface RoomLight {
  ceilingPct?: number;
  wallsPct?: number;
  floorPct?: number;
  furniturePct?: number;
  /** Propustnost oken včetně rámu a znečištění. */
  glassPct?: number;
  /** Odrazivost terénu před okny. */
  groundPct?: number;
}

/** Křivka svítivosti svítidla ze souboru IES nebo EULUMDAT. */
export interface Photometry extends EntityBase {
  name: string;
  manufacturer: string;
  format: 'ies' | 'ldt';
  fileName: string;
  /** Tok svítidla, lm. */
  lumens: number;
  watts: number | null;
  /** Roviny C podle EULUMDAT: C90 leží v podélné ose svítidla. */
  cAngles: number[];
  gammaAngles: number[];
  /** cd na 1000 lm toku svítidla: [rovina C][gama]. */
  candelas: number[][];
  luminous: { lengthMm: number; widthMm: number } | null;
}

/** Údaje výrobce k typu LED pásku; co chybí, se neodhaduje. */
export interface StripSpec {
  /** Nejvyšší délka napájená z jednoho konce, m. */
  maxRunM?: number | undefined;
  rollM?: number | undefined;
  /** Rozteč míst střihu, mm. */
  cutMm?: number | undefined;
  /** Odpor dráhy tam a zpět, Ω/m. */
  loopOhmPerM?: number | undefined;
  /** Úbytek diod v jednom dílku pásku, V. */
  forwardV?: number | undefined;
  /** Rezerva na každý kus, mm. */
  reserveMm?: number | undefined;
  /** Použitelné zbytky na skladě, mm. */
  offcutsMm?: number[] | undefined;
}

/** Údaje k tvárnici pro výkaz a objednávku; co chybí, se nepočítá. */
export interface MasonrySpec {
  /** Dořezy využít napříč stěnami. */
  shareCuts?: boolean | undefined;
  /** Čela na pero a drážku: dva díly jedné tvárnice potřebují opačná čela. */
  profiled?: boolean | undefined;
  /** Prořez pilou, mm. */
  kerfMm?: number | undefined;
  reservePct?: number | undefined;
  palletPcs?: number | undefined;
  glueKgPerM3?: number | undefined;
  glueBagKg?: number | undefined;
  /** Zakládací malta na m³ lože. */
  mortarKgPerM3?: number | undefined;
  mortarBagKg?: number | undefined;
  /** Věncovka: počet líců, délka a tloušťka. */
  ringFaces?: 1 | 2 | undefined;
  ringBlockMm?: number | undefined;
  ringBlockDepthMm?: number | undefined;
  ringInsulationMm?: number | undefined;
  /** Věnec v U profilech: délka kusu a průřez jádra. */
  uProfileMm?: number | undefined;
  uCoreCm2?: number | undefined;
  cornerBars?: number | undefined;
  cornerLengthMm?: number | undefined;
  cornerDiameterMm?: number | undefined;
  ringBars?: number | undefined;
  ringBarMm?: number | undefined;
  barStockM?: number | undefined;
  barLapMm?: number | undefined;
  stirrupStepMm?: number | undefined;
  stirrupLengthMm?: number | undefined;
  stirrupMm?: number | undefined;
  /** Kotva spoje na tupo v každé kolikáté spáře a vruty na kotvu. */
  tieRows?: number | undefined;
  tieScrews?: number | undefined;
  insulationAnchorsPerM2?: number | undefined;
}

/** Uložené nastavení světel místnosti. */
export interface LightScene {
  id: Id;
  name: string;
  /** Kolik hodin ročně scéna svítí; null = nezadané. */
  hoursPerYear: number | null;
  /** Jas světel v %, u CCT i obou bílých. Světlo, které chybí, nesvítí. */
  levels: Record<Id, { levelPct: number; warmPct?: number; coolPct?: number }>;
}

/** Povrchy místnosti: podlaha, sokl, podklad a malba stěn, obklad, podklad a malba stropu. */
export const FINISH_SLOTS = [
  'floor',
  'skirting',
  'wallBase',
  'tile',
  'wallPaint',
  'ceilingBase',
  'ceilingPaint',
] as const;
export type FinishSlot = (typeof FINISH_SLOTS)[number];
/** Skladba povrchů. Hodnota povrchu je název materiálu, chybějící se do výkazu nepočítá. */
export interface RoomFinish extends Partial<Record<FinishSlot, string>> {
  /** Výška obkladu od podlahy; chybí = celá stěna. */
  tileHeightMm?: number;
  /** Délka obkladu, když nejde kolem celé místnosti (kuchyňská linka, sprcha). */
  tileLengthMm?: number;
  /** Hloubka ostění otvorů v obvodových stěnách. */
  revealMm?: number;
}

export interface Room extends EntityBase, Provenance {
  finish?: RoomFinish;
  /** Vlastní skladby místnosti; chybí = podle podlaží. */
  constructions?: SurfaceBuildUp;
  heat?: RoomHeat;
  lighting?: RoomLight;
  lightScenes?: LightScene[];
  floorBuildUpMm?: number | null;
  ceilingBuildUpMm?: number | null;
  floorId: Id;
  boundary: RoomBoundary;
  number: string;
  name: string;
  type: RoomType;
  clearHeightMm: number;
  /** Plocha z tabulky místností výkresu (pro porovnání), m². */
  areaTableM2: number | null;
}

/** Strana stěny při pohledu od počátečního uzlu ke koncovému (jako u otvorů). */
export type WallSide = 'left' | 'right';

/**
 * Poloha prvku nebo rámečku (M2 §6). Na stěně a u okna se souřadnice dopočítají ze stěny/otvoru,
 * takže posun stěny nebo okna prvek posune bez dalšího kroku.
 */
export type DevicePlacement =
  /** Volně (strop, podlaha): střed a natočení v souřadnicích podlaží. */
  | { kind: 'free'; x: number; y: number; rotationDeg: number }
  /** Na líci stěny: vzdálenost od počátečního uzlu po ose, mm. */
  | { kind: 'wall'; wallId: Id; offsetMm: number; side: WallSide }
  /** Vazba na okno (okenní kontakt, žaluzie): posun od středu otvoru podél stěny, mm. */
  | { kind: 'opening'; openingId: Id; alongMm: number; side: WallSide }
  /** Člen rámečku: poloha z rámečku a pořadí v něm. */
  | { kind: 'assembly'; assemblyId: Id };

export type AnchorPlacement = Exclude<DevicePlacement, { kind: 'assembly' }>;

export type DeviceMounting = 'wall' | 'ceiling' | 'floor';

/** Prvek s přípojnými místy (obecný pojem jádra); vlastnosti nese katalogová položka. */
export interface Device extends EntityBase, Provenance {
  floorId: Id;
  /** Kód položky katalogu (katalog trhu nebo vlastní položka v `catalogItems`). */
  catalogCode: string;
  placement: DevicePlacement;
  mounting: DeviceMounting;
  wireDepthMm?: number | null;
  frameDepthMm?: number | null;
  /** Napojení na trasu nebo rovina volného kabelu v rámci podlaží. */
  cableEntry?: 'floorConduit' | 'ceilingConduit' | null;
  /** Společné stmívání oddělených úseků v modelu osvětlení. */
  lightGroupId?: Id | null;
  /** Přímé osvětlení při plném výkonu. U pásku je tok na metr, výkon je v led. */
  light?: {
    watts: number;
    lumens: number;
    beamDeg: number;
    warmShare?: number;
    /** Křivka svítivosti výrobce; úhel se pak nepoužije. */
    photometryId?: Id;
    /** Svítí ke stropu (nepřímé světlo). */
    up?: boolean;
    /** Propustnost rozptylného krytu, %; chybí = bez krytu. */
    diffuserPct?: number;
    /** Teplota chromatičnosti, K; u pásku CCT teplý a studený kanál. Jen pro obraz, lm nemění. */
    colorK?: number;
    warmK?: number;
    coolK?: number;
    /** Nejvyšší příkon kanálů dohromady, ve stejné jednotce jako `watts` (pásek W/m). */
    limitW?: number;
    /** Meze teplého a studeného kanálu zvlášť. */
    channelLimitW?: number[];
  };
  /** LED pásek: spotřeba na metr a délka; nezadané null. */
  led?: {
    /** Spotřeba celého pásku; u barevného platí, dokud nejsou zadané všechny barvy. */
    wattsPerM: number | null;
    lengthM: number | null;
    /** Spotřeba na metr zvlášť pro každou barvu v pořadí žil (CCT 2, RGB 3, RGBW 4…). */
    colorWattsPerM?: (number | null)[];
    /** Napájený z obou konců; chybí = jen ze začátku. */
    feed?: 'both';
    /** Hliníkový profil s délkou tyče, volitelně s difuzorem. */
    profile?: { stickM: number; diffuser: boolean };
    /** Přívody a napojení konektorem; chybí = pájení, do výkazu se nepočítá. */
    connectors?: true;
  } | null;
  /** LED zdroj v místnosti: jmenovitý výkon, W. */
  supplyW?: number | null;
  /** Typ zatížení zásuvky pro bilanci příkonů; nezadaný = příkon není znám. */
  socketLoad?: SocketLoadType | null;
  /** Výška osy nad podlahou, mm; null = zatím nezadaná (výchozí výška kategorie chybí). */
  heightMm: number | null;
  /** Označení / číslo prvku (číslování M2b). */
  label: string;
  /** Přepis instalačního režimu projektu pro prvek a jeho obvod; null = podle projektu (M3b). */
  installMode: InstallMode | null;
}

/** Vícenásobný rámeček: prvky v jedné sestavě, pohybují se spolu. */
export interface Assembly extends EntityBase {
  floorId: Id;
  placement: AnchorPlacement;
  orientation: 'horizontal' | 'vertical';
  /** Členové v pořadí (zleva doprava, shora dolů). */
  members: Id[];
  /** Výška osy rámečku (u svislého středu), mm. */
  heightMm: number | null;
  /** Rozteč středů, mm (z řady v katalogu). */
  pitchMm: number;
  boxType: string | null;
}

// ---------------------------------------------------------------- rozvaděče a propojení (M3)

/** Montáž skříně rozvaděče. */
export const ENCLOSURE_MOUNTINGS = ['flush', 'surface'] as const;
export type EnclosureMounting = (typeof ENCLOSURE_MOUNTINGS)[number];

/**
 * Skříň rozvaděče (M5). Nezadané hodnoty jsou null: automatické rozložení pak navrhne nejmenší
 * typickou skříň, do které se přístroje vejdou (M5 Q30).
 */
export interface PanelEnclosure {
  rows: number | null;
  /** Moduly (TE) na řadu; 1 modul = 17,5 mm. */
  modulesPerRow: number | null;
  mounting: EnclosureMounting | null;
  /** Požadovaná rezerva modulů v %. */
  reservePct: number | null;
  manufacturer: string | null;
  type: string | null;
  /** v15: rozměry skříně podle výkresu nebo katalogu (šířka, výška, hloubka), mm. */
  dimensionsMm: [number, number, number] | null;
  /** v15: krytí („IP40/20B“), jak ho uvádí výkres. */
  ip: string | null;
  /** v15: největší proud skříně, A (z výkresu; nic se nevymýšlí). */
  maxCurrentA: number | null;
  /** Největší ztráty, které skříň podle výrobce odvede, W; chybí = nezadáno. */
  maxLossW?: number | null;
  /** Oteplení, pro které výrobce ztráty uvádí, K. */
  maxRiseK?: number | null;
  /** v15: moduly (TE) navíc mimo DIN lišty přístrojů (např. pro komunikační techniku). */
  modulesExtra: number | null;
  /** v15: poznámky k rezervě doslovně z výkresu. */
  reserveNotes: string[];
}

/** Rozvaděč (rozdělovač): značka v půdorysu + přístroje. */
export interface Panel extends EntityBase {
  /** Prvek v půdorysu, který rozvaděč zobrazuje (kategorie katalogu `panel`). */
  deviceId: Id;
  /** Označení (RP, RG, RE). */
  label: string;
  /** Nadřazený rozvaděč, ze kterého je napájen; null = přívod / zatím nezadáno. */
  fedFrom: Id | null;
  /**
   * Vývod (jistič, RCBO) nadřazeného rozvaděče, ze kterého je tento napájen (M5 Q34); null =
   * nezadáno. Je-li zadán, `fedFrom` je rozvaděč toho vývodu.
   */
  feedDeviceId: Id | null;
  /** Podlaží, která rozvaděč napájí (návrh zapojení, M3b Q12); null = všechna. */
  floorIds: Id[] | null;
  enclosure: PanelEnclosure;
  /** Soudobost mezi obvody rozvaděče (0–1); chybí = nezadáno, sčítá se plně. */
  demandFactor?: number;
  /** Příslušenství (hřebeny, bloky, záslepky, dutinky): kód výrobku → počet kusů. */
  accessories?: Record<string, number>;
}

export type PanelDeviceKind = (typeof PANEL_DEVICE_KINDS)[number];

/** Přístroje rozvaděče, které jsou účastníky sběrnice KNX (mají fyzickou adresu). */
export const KNX_BUS_KINDS: readonly PanelDeviceKind[] = [
  'knxActuator',
  'knxBinaryInput',
  'knxIp',
  'knxUsb',
  'knxLogic',
  'knxGateway',
];

/** Přístroje, na které nejde připojit prvek z půdorysu (nemají vývod, který by aplikace vedla). */
export const NO_OUTPUT_KINDS: readonly PanelDeviceKind[] = [
  'rcd',
  'knxBinaryInput',
  'fuseSwitch',
  'afdd',
  'timer',
  'voltageRelay',
  'socketDin',
  'transformer',
  'dcSupply',
  'knxCoupler',
  'knxUsb',
  'knxLogic',
  'knxGateway',
];

/**
 * Druh kanálu KNX aktoru podle sortimentu výrobců: spínací (i s měřením proudu), univerzální
 * spínací / žaluziový, žaluziový 230 V a 24 V DC, stmívací fázový a 1–10 V, LED s konstantním
 * napětím (CV) a proudem (CC), DALI brána, topný pro termopohony, fan-coil a analogový výstup.
 */
export type ActuatorChannelType = (typeof ACTUATOR_CHANNEL_TYPES)[number];

/**
 * Přístroj v rozvaděči. Hodnoty zadává uživatel; chybějící = null (nic se nevymýšlí).
 * Jistič a RCBO mají jeden vývod (1), aktor kanály 1…channels (A, B, …), chránič žádný.
 */
export interface PanelDevice extends EntityBase, Provenance {
  modelCode?: string;
  panelId: Id;
  /** Označení (FA20, FI02, AK1). */
  label: string;
  kind: PanelDeviceKind;
  /** Vypínací charakteristika jističe (B, C, D). */
  characteristic: string | null;
  ratedCurrentA: number | null;
  poles: number | null;
  /**
   * Fáze, na kterých přístroj je (seřazené, 1–3); null = nezadáno. U jističe určuje fázi obvodu,
   * pokud ji obvod nemá zadanou.
   */
  phases: LinePhase[] | null;
  /** Chránič a RCBO: jmenovitý reziduální proud, mA. */
  residualMa: number | null;
  /** Chránič a RCBO: typ (AC, A, F, B). */
  rcdType: string | null;
  /** Chránič, pod kterým přístroj je. */
  rcdId: Id | null;
  /** Aktor: druh a počet kanálů. */
  channelType: ActuatorChannelType | null;
  channels: number | null;
  /**
   * Aktor: jistič, ze kterého je napájen. Žaluziový aktor z něj napájí elektroniku (svorky L a N
   * dole) a kanály bez vlastního jističe.
   */
  supplyId: Id | null;
  /**
   * Žaluziový aktor: jistič společného L každého kanálu (index = kanál − 1); null nebo chybějící
   * položka = jistič aktoru (`supplyId`).
   */
  channelSupplies?: (Id | null)[];
  /** Aktor: odběr ze sběrnice KNX, mA (zadá uživatel; nic se nevymýšlí). */
  busCurrentMa: number | null;
  /** Zdroj 12/24 V DC: výstupní napětí (V) a jmenovitý výkon (W). */
  dcVoltageV?: number | null;
  dcPowerW?: number | null;
  /** Zdroj 12/24 V DC: výrobce dovoluje paralelní provoz a zdroj v něm má pracovat. */
  parallel?: boolean;
  /**
   * LED aktor: nejvyšší proud jednoho kanálu podle výrobce, A. Žaluziový aktor: spínací proud
   * kontaktu kanálu podle výrobce, A.
   */
  channelMaxA?: number | null;
  /** LED aktor: nejvyšší celkový proud aktoru podle výrobce, A; bez něj součet kanálů. */
  inputMaxA?: number | null;
  /** LED aktor: jmenovitý proud pojistky v přívodu V+ ze zdroje, A. */
  fuseA?: number | null;
  /** Místo této pojistky na liště přístrojů; bez něj je mezi řadovými svorkami. */
  fuseSlot?: PanelSlot | null;
  /** Šířka v modulech (TE); null = výchozí šířka podle druhu a pólů (M5 Q29). */
  modules: number | null;
  /** Poloha na DIN liště (řada od 0, modul od 0 zleva); null = zatím nerozmístěno. */
  slot: PanelSlot | null;
  /** v15: popis vývodu („WALL BOX (VÝVOD)“). */
  description: string | null;
  /** v15: vypínací schopnost jističe, kA. */
  breakingKa: number | null;
  /**
   * v15: kabel vývodu podle výkresu („CYKY-J 5x4“); použije se, když obvod nemá trasu
   * v půdorysu.
   */
  feederCable: string | null;
  /** v15: poznámka k přístroji. */
  note: string | null;
  /** Měření a doklady výrobce pro kontrolu ochran. */
  protection?: DeviceProtection;
}

/** Poloha přístroje v rozvaděči: řada (shora, od 0) a první modul zleva (od 0). */
export interface PanelSlot {
  row: number;
  index: number;
  /** Poloha zadaná uživatelem (přetažením); automatické rozložení ji nemění. */
  manual: boolean;
}

/**
 * Popisek obvodu z výkresu elektroinstalace podlaží (M7b): „RP/FA20.1“ = rozvaděč RP, vývod FA20,
 * první prvek na vývodu. Páruje se s přístroji podle označení; bez protějšku je to nález.
 */
export interface CircuitLabel extends EntityBase, Provenance {
  floorId: Id;
  text: string;
  /** Označení rozvaděče (RP). */
  panelLabel: string;
  /** Označení přístroje v rozvaděči (FA20). */
  deviceLabel: string;
  /** Pořadí prvku na vývodu; null = popisek ho nemá. */
  order: number | null;
  /** Poloha v souřadnicích podlaží, mm; null = výkres není podkladem podlaží (poloha neznámá). */
  x: number | null;
  y: number | null;
}

/** Kam vede připojení prvku (uplink): vývod/kanál přístroje, nebo předchozí prvek obvodu. */
export type ConnectionTarget =
  | {
      kind: 'panelDevice';
      panelDeviceId: Id;
      channel: number;
      /** Kanály dalších barev LED pásku (RGB: zelená, modrá); chybí = sousední za `channel`. */
      more?: number[];
    }
  | { kind: 'device'; deviceId: Id };

/** Připojení prvku (nejvýš jedno na prvek). Obvod se z grafu připojení odvozuje. */
export interface Connection extends EntityBase {
  deviceId: Id;
  to: ConnectionTarget;
  /** Kabel vede mezi svorkami spínačů řazení 6 a 7 (schodišťové zapojení), ne jen dál po obvodu. */
  traveller?: true;
}

export const CONTROL_FUNCTIONS = ['switch', 'dim', 'blind', 'scene'] as const;
export type ControlFunction = (typeof CONTROL_FUNCTIONS)[number];

/**
 * Co ovladač ovládá: prvek (klasický spínač → svítidlo), kanál aktoru (KNX), nebo centrální
 * funkci či sadu scén (`Project.knxFunctions`).
 */
export type ControlTarget =
  | { kind: 'device'; deviceId: Id }
  | { kind: 'channel'; panelDeviceId: Id; channel: number }
  | { kind: 'function'; functionId: Id };

export const KEY_ACTIONS = [
  'toggle',
  'on',
  'off',
  'brighter',
  'darker',
  'up',
  'down',
  // krátký krok lamel; za jízdy zastaví
  'stepUp',
  'stepDown',
  'scene',
] as const;
export type KeyAction = (typeof KEY_ACTIONS)[number];
export interface KeyBinding {
  key: number;
  long: boolean;
  action: KeyAction;
  scene?: number;
}

/** Ovládací vazba ovladač → ovládaný. Skupinovou adresu nese `GroupAddress` (cíl + funkce). */
export interface ControlLink extends EntityBase {
  binding?: KeyBinding;
  controllerId: Id;
  target: ControlTarget;
  function: ControlFunction;
  /** Výstupní svorka spínače řazení 5 (1 nebo 2); chybí = výstup není určený. */
  output?: 1 | 2;
}

// ---------------------------------------------------------------- obvody, fáze a KNX (M3b)

/** Instalační režim (SPEC Modul 3): hybrid = zásuvky klasicky, světla a žaluzie přes KNX. */
export const INSTALL_MODES = ['classic', 'knx', 'hybrid'] as const;
export type InstallMode = (typeof INSTALL_MODES)[number];

export const PHASES = ['L1', 'L2', 'L3', '3f'] as const;
export type Phase = (typeof PHASES)[number];
export const LINE_PHASES = ['L1', 'L2', 'L3'] as const;
export type LinePhase = (typeof LINE_PHASES)[number];

/**
 * Obvod: vývod přístroje (jistič, RCBO) s uloženými údaji. Prvky obvodu se odvozují z grafu
 * připojení; ukládá se jen to, co z grafu nevyplyne (fáze).
 */
export interface Circuit extends EntityBase {
  panelDeviceId: Id;
  channel: number;
  phase: Phase | null;
  /** Instalovaný příkon zadaný uživatelem, W; nahrazuje součet z katalogu. */
  installedW?: number;
  /** Soudobost obvodu (0–1); má přednost před součinitelem druhu spotřeby. */
  demandFactor?: number;
}

/** KNX linie (SPEC: BusLine): fyzická adresa oblast.linie, zdroj, rozvaděč. */
export interface BusLine extends EntityBase {
  topology?: 'chain' | 'star' | 'tree';
  area: number;
  line: number;
  /** Proud zdroje linie, mA; null = nezadáno. */
  supplyMa: number | null;
  panelId: Id | null;
  /**
   * Ruční pořadí účastníků v řetězu kabelu linie (prvky od rozvaděče, M4b); null = automaticky
   * (nejbližší soused + 2-opt). Účastníci, kteří v pořadí chybí, se připojí na konec automaticky.
   */
  order: Id[] | null;
}

/** Účastník sběrnice: prvek v půdorysu (tlačítko, čidlo), nebo aktor v rozvaděči. */
export type BusMemberRef =
  { kind: 'device'; deviceId: Id } | { kind: 'panelDevice'; panelDeviceId: Id };

/** Zařazení účastníka do linie; fyzická adresa = oblast.linie.index. */
export interface BusMember extends EntityBase {
  lineId: Id;
  member: BusMemberRef;
  index: number;
}

/**
 * Schéma tříúrovňových skupinových adres (M3b Q16); `roles` = oblast / role / funkce podle
 * `Project.knxScheme`.
 */
export const GROUP_ADDRESS_SCHEMES = ['functionFloor', 'floorFunction', 'roles'] as const;
export type GroupAddressScheme = (typeof GROUP_ADDRESS_SCHEMES)[number];

/** Skupinová adresa role cíle (sdílí ji všechny ovladače téhož cíle a role). */
export interface GroupAddress extends EntityBase {
  target: ControlTarget;
  function: ControlFunction;
  /** Tříúrovňová adresa „hlavní/střední/pod“. */
  address: string;
  name: string;
  /** Role ve funkci; chybí u adres z dřívějších verzí (odvodí se z `function`). */
  role?: GaRole;
  /** Datový typ „1.001“; null = neurčený, chybí = podle role. */
  dpt?: string | null;
  /** Objekt nemusí mít každý přístroj: ověřit podle přístroje. */
  verify?: true;
}

/** Kde centrální povel nebo scéna platí. */
export type KnxScope =
  { kind: 'project' } | { kind: 'floor'; floorId: Id } | { kind: 'room'; roomId: Id };
export interface KnxSceneState {
  deviceId: Id;
  role: SceneRole;
  /** 0/1, %, K, nebo barva #rrggbb či #rrggbbww podle role. */
  value: number | string;
}
export interface KnxScene {
  /** Číslo scény 1–64, jak ho ukazuje ETS. */
  number: number;
  name: string;
  states: KnxSceneState[];
}
/** Čas programu: hodina dne, nebo posun od východu či západu slunce v minutách. */
export type KnxMoment =
  | { kind: 'time'; minutes: number }
  | { kind: 'sunrise'; offsetMin: number }
  | { kind: 'sunset'; offsetMin: number };
/** Funkce KNX nad víc přístroji. Adresu centrálního povelu a scén nese `GroupAddress`. */
export type KnxFunction = EntityBase &
  (
    | { kind: 'central'; name: string; scope: KnxScope; role: CentralRole; except: Id[] }
    | { kind: 'scenes'; name: string; scope: KnxScope; scenes: KnxScene[] }
    /** Schodišťový automat nebo doběh čidla pohybu. */
    | { kind: 'offDelay'; deviceId: Id; seconds: number }
    | {
        kind: 'schedule';
        name: string;
        /** 1 = pondělí, 7 = neděle. */
        days: number[];
        at: KnxMoment;
        functionId: Id;
        /** Hodnota centrálního povelu, u scén číslo scény. */
        value: number;
      }
  );

// ---------------------------------------------------------------- trasy a vedení (M4)

/** Typ uložení hrany trasy (SPEC Modul 4); `riser` = stoupačka mezi podlažími. */
export const ROUTE_LAYINGS = [
  'wallChase',
  'floorConduit',
  'ceilingConduit',
  'trunking',
  'tray',
  'drywall',
  'riser',
] as const;
export type RouteLaying = (typeof ROUTE_LAYINGS)[number];

/** Uzel trasy: poloha v podlaží a výška nad podlahou podlaží (strop = světlá výška). */
export interface RouteNode extends EntityBase {
  floorId: Id;
  x: number;
  y: number;
  zMm: number;
}

/** Pro které kabely trasa je (v2 S2 Q70): obojí, jen silnoproud (silové a sběrnice), jen slaboproud. */
export const PIPE_DISCIPLINES = [
  'water',
  'waste',
  'heating',
  'ventilation',
  'gas',
  'earthing',
] as const;
/** Trasa jiné profese: kabely jí nevedou, jen s ní nesmí kolidovat. */
export const isPipe = (d: RouteDiscipline) => (PIPE_DISCIPLINES as readonly string[]).includes(d);
export const ROUTE_DISCIPLINES = ['all', 'electrical', 'lowVoltage', ...PIPE_DISCIPLINES] as const;
export type RouteDiscipline = (typeof ROUTE_DISCIPLINES)[number];

/**
 * Oddělení slaboproudu od silnoproudu ve společné trase (v2 S2 Q70): vlastní trubka / chránička,
 * přepážka ve žlabu, odstup (prohlášení projektanta; velikost podle normy v profilu).
 */
/** Co potrubí vede. Kanalizace médium nevolí, trasa `waste` je vždy odpad. */
export const MEDIA_OF = {
  water: ['cold', 'hot', 'circulation', 'irrigation'],
  waste: ['sewage'],
  heating: [],
  ventilation: ['supplyAir', 'extractAir', 'outdoorAir', 'exhaustAir'],
  gas: [],
  /** Účel vodiče: zemnič, jímací vedení, svod a ochranné pospojování. */
  earthing: ['electrode', 'airTermination', 'downConductor', 'bonding'],
} as const satisfies Record<(typeof PIPE_DISCIPLINES)[number], readonly string[]>;
export type PipeMedium = (typeof MEDIA_OF)[keyof typeof MEDIA_OF][number];
export const PIPE_MEDIA = [
  ...MEDIA_OF.ventilation,
  ...MEDIA_OF.water,
  ...MEDIA_OF.waste,
  ...MEDIA_OF.earthing,
] as const satisfies readonly PipeMedium[];

/** Druh čáry potrubí ve výkresu: médium, nebo profese, když médium není (kanalizace = `sewage`). */
export type PipeStroke = PipeMedium | 'water' | 'heating' | 'ventilation' | 'gas' | 'earthing';

export const UNIT_KINDS = [
  'ahu',
  'supplyVent',
  'extractVent',
  'outdoorGrille',
  'exhaustGrille',
  'waterInlet',
  'waterHeater',
  'washbasin',
  'kitchenSink',
  'shower',
  'bath',
  'wc',
  'dishwasher',
  'washer',
  'tap',
  'floorDrain',
  'sewerOutlet',
  'irrigationValve',
  'sprinkler',
  'dripLine',
  'manifold',
  'radiator',
  'heatSource',
  'airRod',
  'earthRod',
  'testJoint',
] as const;
export type UnitKind = (typeof UNIT_KINDS)[number];
/** Přípojka zařízení. Průtok je návrhový: vzduch m³/h, kapaliny l/min; null = nezadaný. */
export interface ServicePort {
  medium: PipeMedium;
  flow: number | null;
  /** Výška napojení nad čistou podlahou, mm; null = ve výšce potrubí. */
  zMm: number | null;
}
/** Zařízení nebo koncový prvek vzduchotechniky, vody, kanalizace a závlahy. */
export interface ServiceUnit extends EntityBase {
  floorId: Id;
  x: number;
  y: number;
  kind: UnitKind;
  name: string;
  ports: ServicePort[];
  /** Prvek, který ovládá ventil závlahy (výstup aktoru, relé). */
  controlDeviceId?: Id;
  /** Typ radiátoru, název z `HeatSettings.radiators.types`. */
  radiator?: string;
}
/** Součinitel prostupu tepla konstrukce s doloženým zdrojem. */
export interface HeatSurfaceInput {
  u: number;
  /** Teplota za podlahou nebo stropem, °C; bez ní venkovní. */
  otherC?: number | undefined;
  source: string;
}
/** Vodivost materiálu s doloženým zdrojem, W/mK. */
export interface HeatMaterial {
  lambda: number;
  source: string;
}
/** Vrstva skladby pro výpočet prostupu tepla. */
export interface HeatLayer extends WallLayer {
  /** Odpor vrstvy, m²K/W, místo výpočtu z vodivosti (uzavřená vzduchová mezera). */
  r?: number | undefined;
  /** Výztuha procházející vrstvou (krokve, sloupky) a její podíl na ploše, %; null = nezadaný. */
  bridge?: { material: string; pct: number | null } | undefined;
}
export interface HeatAssembly {
  /** Od interiéru ven. */
  layers: HeatLayer[];
  /** Co je za konstrukcí; bez hodnoty podle druhu a podlaží. */
  outer?: 'air' | 'ground' | 'room' | undefined;
  /** Teplota za podlahou nebo stropem, °C; bez ní venkovní. */
  otherC?: number | undefined;
}
/** Vstupy tepelného výpočtu. Klíč konstrukce: `wall:typ:tloušťka`, `opening:druh`, `floor:ID`. */
export interface HeatSettings {
  outdoorC?: number | undefined;
  /** Přirážka k U obálky na tepelné mosty, W/m²K. */
  bridgeU?: number | undefined;
  /** Účinnost zpětného získávání tepla u přívodních vyústek, %. */
  recoveryPct?: number | undefined;
  /** Ručně zadané U; má přednost před skladbou. */
  surfaces?: Record<string, HeatSurfaceInput> | undefined;
  /** Vodivosti podle názvu materiálu, společné všem skladbám. */
  materials?: Record<string, HeatMaterial> | undefined;
  /** Skladby pro výpočet U; stěna bez skladby použije vrstvy z modelu. */
  assemblies?: Record<string, HeatAssembly> | undefined;
  floor?:
    | {
        supplyC?: number | undefined;
        returnC?: number | undefined;
        outerMm?: number | undefined;
        boreMm?: number | undefined;
        maxLoopM?: number | undefined;
        /** Výkon podlahy podle rozteče z podkladů výrobce. */
        output?: { spacingMm: number; wPerM2: number }[] | undefined;
        source?: string | undefined;
      }
    | undefined;
  radiators?: RadiatorSettings | undefined;
  source?: HeatSourceSettings | undefined;
}
/** Typ radiátoru z katalogu výrobce. */
export interface RadiatorType {
  name: string;
  /** Výkon při jmenovitých teplotách, W. */
  watts: number;
  /** Teplotní exponent. */
  exponent: number;
}
export interface RadiatorSettings {
  supplyC?: number | undefined;
  returnC?: number | undefined;
  /** Jmenovité teploty, pro které výrobce udává výkon. */
  ratedSupplyC?: number | undefined;
  ratedReturnC?: number | undefined;
  ratedRoomC?: number | undefined;
  types?: RadiatorType[] | undefined;
  source?: string | undefined;
}
/** Zdroj tepla podle podkladů výrobce a provozu domu. */
export interface HeatSourceSettings {
  /** Výkon podle venkovní teploty; jediný bod = stálý výkon. */
  points?: { outdoorC: number; kw: number }[] | undefined;
  backupKw?: number | undefined;
  /** Teplo vyrobené za rok z 1 kWh energie: roční topný faktor nebo účinnost. */
  seasonFactor?: number | undefined;
  /** Délka topné sezony a její střední venkovní teplota. */
  seasonDays?: number | undefined;
  seasonMeanC?: number | undefined;
  /** Opravný součinitel roční potřeby tepla. */
  correction?: number | undefined;
  /** Denní potřeba teplé vody v litrech a její teploty. */
  waterLitres?: number | undefined;
  hotC?: number | undefined;
  coldC?: number | undefined;
  /** Zásobník teplé vody, l. */
  tankL?: number | undefined;
  /** Akumulační nádrž topení, l, a využitelný rozdíl teplot, K. */
  bufferL?: number | undefined;
  bufferK?: number | undefined;
  source?: string | undefined;
}
export interface RoomHeat {
  tempC?: number | undefined;
  /** Venkovní vzduch infiltrací a okny; vyústky jednotky se přičtou samy. */
  airM3h?: number | undefined;
  floor?:
    | {
        manifoldId: Id;
        spacingMm: number;
        /** Vytápěná plocha; bez ní celá místnost. */
        areaM2?: number | undefined;
        /** Přívod k rozdělovači tam i zpět, m; bez něj se odhadne z výkresu. */
        leadM?: number | undefined;
      }
    | undefined;
}

/**
 * Podklady uzemnění a hromosvodu. Meze určuje projektant, aplikace žádnou nenavrhuje; chybějící
 * údaj se ohlásí.
 */
export interface EarthingSettings {
  /** Má stavba mít hromosvod? Bez hodnoty není rozhodnuto. */
  lps?: boolean | undefined;
  /** Podklad rozhodnutí, např. analýza rizika a její autor. */
  lpsSource?: string | undefined;
  minDowns?: number | undefined;
  maxSpacingM?: number | undefined;
  /** Největší dovolený odpor uzemnění, Ω. */
  maxOhm?: number | undefined;
  limitsSource?: string | undefined;
  measuredOhm?: number | undefined;
  /** Kdo a kdy měřil. */
  measuredBy?: string | undefined;
}

/** Skupina potrubí se společnou řadou trubek a podklady výpočtu. */
export const SIZING_GROUPS = ['water', 'irrigation', 'air'] as const;
export type SizingGroup = (typeof SIZING_GROUPS)[number];
/** Podklady dimenzování; tlaky vody v kPa, vzduchu v Pa. Chybějící hodnota = výpočet se neudělá. */
export interface PipeSizing {
  /** Nejvyšší rychlost, m/s. */
  maxMs?: number | undefined;
  /** Drsnost stěny, mm. */
  roughnessMm?: number | undefined;
  /** Kolikrát zvýšit ztrátu třením o místní odpory; 1 = bez nich. */
  localFactor?: number | undefined;
  /** Místní odpory z kolen a odboček na cestě; bez hodnoty platí násobek `localFactor`. */
  local?: 'fittings' | undefined;
  /** Poloměr osy kolena ÷ vnitřní průměr trubky; 0,5 = ostré koleno. */
  bendRatio?: number | undefined;
  /** Dostupný tlak: přetlak v přípojce, nebo externí tlak ventilátoru. */
  supply?: number | undefined;
  /** Potřebný tlak na konci: přetlak před výtokem, nebo ztráta vyústky. */
  outlet?: number | undefined;
  /** Ztráta ohřívače u vody, ventilu u závlahy. */
  device?: number | undefined;
  /** Vyráběná řada, vnější a vnitřní průměr v mm. */
  sizes?: { outerMm: number; boreMm: number }[] | undefined;
  source?: string | undefined;
}
export interface ServiceSettings {
  /** Nejmenší spád kanalizace podle projektanta, %; bez hodnoty se hlídá jen protispád. */
  minSlopePct?: number | undefined;
  /** Výpočtový průtok vody: součet odběrů, nebo odmocnina součtu čtverců (obytné budovy). */
  waterDemand?: 'sum' | 'root' | undefined;
  sizing?: Partial<Record<SizingGroup, PipeSizing>> | undefined;
}

export const LV_SEPARATIONS = ['conduit', 'partition', 'distance'] as const;
export type LvSeparation = (typeof LV_SEPARATIONS)[number];

/** Pojmenovaná trasa (T1, S1…): skupina hran nakreslená naráz; uživatel ji přejmenuje a vybírá u kabelu. */
export interface Route extends EntityBase {
  label: string;
  discipline: RouteDiscipline;
  /** Oddělení slaboproudu ve společné trase; null = nezadáno (nález, vedou-li tudy oba druhy). */
  lvSeparation: LvSeparation | null;
  /** Vnější průměr potrubí včetně izolace, mm; jen u ostatních profesí. */
  diameterMm?: number;
  /** Vnitřní průměr, mm; bez něj se nepočítá rychlost. */
  boreMm?: number;
  /** Médium vody a větrání, účel vodiče u uzemnění. */
  medium?: PipeMedium;
  /** Vodič uzemnění, hromosvodu nebo pospojování, např. FeZn 30 × 4 mm. */
  material?: string;
}
/** Čára potrubí ve výkresu; null = kabelová trasa. */
export const pipeStroke = (r: Pick<Route, 'discipline' | 'medium'>): PipeStroke | null => {
  const d = r.discipline;
  if (d === 'waste') return 'sewage';
  if (d === 'all' || d === 'electrical' || d === 'lowVoltage') return null;
  return r.medium ?? d;
};

/**
 * Prostup stavbou v daném místě. Patří k místu, ne ke stěně: když se stěna posune, prostup v ní
 * přestane být a vedení čeká na nové schválení.
 */
export interface Passage extends EntityBase {
  name: string;
  floorId: Id;
  x: number;
  y: number;
  /** Střed nad čistou podlahou; null = prostup stropem nad podlažím. */
  zMm: number | null;
  shape: 'round' | 'rect';
  /** U stěny podél osy, u stropu ve směru x. */
  widthMm: number;
  /** U stěny svisle, u stropu ve směru y. */
  heightMm: number;
  /** Kdo a kdy prostup schválil; null = jen návrh. */
  approval: { by: string; on: string } | null;
}

/** Hrana trasy mezi dvěma uzly; stoupačka spojuje uzly dvou podlaží (M4 Q20). */
export interface RouteEdge extends EntityBase {
  /** Trasa, ke které hrana patří. */
  routeId: Id;
  a: Id;
  b: Id;
  laying: RouteLaying;
  /** Hrana nakreslená po stěně (instalační zóny, svislé napojení prvků). */
  wallId: Id | null;
  /** Kapacita jako počet kabelů (M4 Q22); null = nezadaná. */
  maxCables: number | null;
  /**
   * Obvody (`přístroj#kanál`), pro které automatický návrh úsek vedl. Platí jen pro úsek, na
   * který uživatel nesáhl; kabel obvodu bez jiné cesty smí vést i jinudy.
   */
  circuits?: string[];
}

/** Bod uložené (zmrazené) cesty kabelu. */
export interface PathPoint {
  floorId: Id;
  x: number;
  y: number;
  zMm: number;
}

/** Cesta zamčeného kabelu: body, hrany a délka v okamžiku zamčení (M4 Q19). */
export interface FrozenPath {
  points: PathPoint[];
  edgeIds: Id[];
  lengthMm: number;
}

/** Druh kabelu: silový, sběrnice KNX, datový a koaxiální (slaboproud, v2 S2). */
/**
 * `signal` = vodiče bezpotenciálového kontaktu (okenní kontakt) na binární vstup,
 * `alarm` = smyčka, sběrnice nebo výstup zabezpečení (EZS).
 */
export const CABLE_KINDS = ['power', 'bus', 'data', 'coax', 'signal', 'alarm'] as const;
export type CableKind = (typeof CABLE_KINDS)[number];

/**
 * Rozhodnutí uživatele o kabelu, který napájí prvek (silový: z jeho připojení; sběrnicový: od
 * předchozího účastníka linie). Kabel bez rozhodnutí entitu nemá, cesta se počítá živě.
 */
export interface Cable extends EntityBase {
  deviceId: Id;
  kind: CableKind;
  /** Pořadí portu prvku daného druhu (zásuvka 2× RJ45 má porty 0 a 1); silový a sběrnice 0. */
  port: number;
  /** Typ kabelu; null = výchozí kabel z katalogu prvku. */
  cableType: string | null;
  /** Trasy, kterými musí kabel vést (aspoň jednou hranou), v pořadí od prvku. */
  viaRoutes: Id[];
  /** Vedení volně (mimo trasy) – vyvolá upozornění. */
  free: boolean;
  /** Vedení jen tohoto kabelu stropem / podlahou; chybí = podle prvků na koncích. */
  entry?: 'floorConduit' | 'ceilingConduit';
  /**
   * Body zalomení volného vodiče v půdorysu podlaží prvku, od prvku k cíli (M4b); prázdné =
   * přímá čára. Vodič se zalomenými body je vždy volný.
   */
  bends: Point[];
  /** Zamčený kabel: uložená cesta, přepočet ji nemění. */
  frozen: FrozenPath | null;
}

/** Přístroje datového rozvaděče (v2 S2). */
export const RACK_DEVICE_KINDS = [
  'patchPanel',
  'switch',
  'router',
  'shelf',
  'pdu',
  'tvSplitter',
  'nvr',
  'ups',
  'rps',
] as const;
export type RackDeviceKind = (typeof RACK_DEVICE_KINDS)[number];

/** Datový rozvaděč 19″ (v2 S2 Q60): zobrazuje ho prvek v půdorysu (kategorie katalogu `rack`). */
export interface Rack extends EntityBase {
  deviceId: Id;
  /** Označení (DR1…). */
  label: string;
  heightU: number;
  depthMm: number | null;
  widthMm?: number | null;
  /** Podlaží, která rack obsluhuje (přiřazení podle podlaží, Q67); null = všechna. */
  floorIds: Id[] | null;
  /** Teplo, které skříň podle výrobce odvede, W; chybí nebo null = nezadáno. */
  maxHeatW?: number | null;
}

/** Přístroj v racku na pozici U (1 = nahoře). */
export interface RackDevice extends EntityBase, Provenance {
  modelCode?: string;
  rackId: Id;
  kind: RackDeviceKind;
  /** Označení (P1, SW1…). */
  label: string;
  positionU: number;
  heightU: number;
  /** Počet portů (patch panel, switch, rozbočovač); 0 = bez portů. */
  ports: number;
  /** Switch s PoE. */
  poe: boolean;
  /** PoE rozpočet switche, W; null = neznámý (katalog). */
  poeBudgetW: number | null;
  /** Výjimky z výchozího RJ45 a PoE switche. Čísla portů od 1. */
  portSettings?: {
    port: number;
    poe: boolean;
    sfp: boolean;
    speedMbps: number | null;
    /** Nejvyšší výkon PoE portu podle výrobce, W; chybí nebo null = neznámý. */
    poeW?: number | null | undefined;
  }[];
  /** Hloubka a vlastní příkon, když je neuvádí model nebo platí jiné; chybí = podle modelu. */
  depthMm?: number | null;
  powerW?: number | null;
  /** Disky v záznamníku. */
  drives?: { count: number; capacityTb: number | null };
}

/**
 * Propojení portu prvku (zásuvka, AP, kamera) na port patch panelu nebo rozbočovače a dál
 * volitelně na port switche (v2 S2). Kabel vede z prvku do prvku racku.
 */
export interface PortLink extends EntityBase {
  deviceId: Id;
  /** `data` nebo `coax`; pořadí portu prvku toho druhu. */
  kind: 'data' | 'coax';
  port: number;
  rackDeviceId: Id;
  rackPort: number;
  /** Port switche (patch kabel); null = nezapojeno. */
  switchDeviceId: Id | null;
  switchPort: number | null;
  origin: 'auto' | 'manual';
  locked: boolean;
}

/** Kabel s RJ45 (na SFP s modulem), optika s moduly, nebo přímý kabel SFP (DAC). */
export const RACK_LINK_MEDIA = ['copper', 'fiber', 'dac'] as const;
export type RackLinkMedium = (typeof RACK_LINK_MEDIA)[number];

/** Propojení dvou aktivních přístrojů (router–switch, switch–switch), i mezi racky. */
export interface RackLink extends EntityBase {
  /** Porty od 0. */
  a: { rackDeviceId: Id; port: number };
  b: { rackDeviceId: Id; port: number };
  medium: RackLinkMedium;
  /** Délka kabelu, m; null = nezadaná. */
  lengthM: number | null;
}

/** Virtuální síť s podsítí IPv4. */
export interface Vlan extends EntityBase {
  /** Číslo VLAN 1–4094. */
  vid: number;
  name: string;
  /** CIDR, např. 192.168.10.0/24; null = nezadáno. */
  subnet: string | null;
  gateway: string | null;
  /** Rozsah, který přiděluje DHCP; null = nezadáno. */
  dhcp: { from: string; to: string } | null;
}

/** Zařazení prvku nebo přístroje racku do VLAN. Právě jedno z `deviceId` a `rackDeviceId`. */
export interface NetAddress extends EntityBase {
  vlanId: Id;
  deviceId: Id | null;
  rackDeviceId: Id | null;
  /** Pevná adresa IPv4; null = přiděluje DHCP. */
  ip: string | null;
}

/** Zapojení prvku EZS: vstup (hvězda), sběrnice, výstup (siréna) nebo bezdrátově. */
export const ALARM_CONNECTIONS = ['input', 'bus', 'output', 'wireless'] as const;
export type AlarmConnection = (typeof ALARM_CONNECTIONS)[number];
/** Sabotážní kontakt: žádný, ve stejné smyčce s čidlem, nebo na vlastním vstupu. */
export const ALARM_TAMPERS = ['none', 'loop', 'separate'] as const;
export type AlarmTamper = (typeof ALARM_TAMPERS)[number];
/** Reakce zóny: okamžitá, zpožděná, následná, 24hodinová, požár, plyn, zaplavení. */
export const ALARM_ZONE_TYPES = [
  'instant',
  'delayed',
  'follow',
  '24h',
  'fire',
  'gas',
  'flood',
] as const;
export type AlarmZoneType = (typeof ALARM_ZONE_TYPES)[number];

/** Ústředna EZS, nebo její expandér (`panelId`). */
export interface AlarmUnit extends EntityBase {
  /** Prvek ve výkresu. */
  deviceId: Id;
  /** null = ústředna; jinak ústředna, ke které expandér patří. */
  panelId: Id | null;
  label: string;
  /** Počet drátových vstupů. */
  inputs: number;
  /** Expandér: předchozí prvek na sběrnici; null = přímo z ústředny. */
  afterDeviceId: Id | null;
  /** Vlastní klidový odběr, mA; null = nezadáno. */
  standbyMa: number | null;
  /** Proud, který zdroj jednotky dodá, mA; null = nezadáno. */
  supplyMa: number | null;
  batteryAh: number | null;
  /** Požadovaná doba zálohy, h; null = nezadáno. */
  backupHours: number | null;
}

export interface AlarmPartition extends EntityBase {
  /** Ústředna. */
  panelId: Id;
  number: number;
  name: string;
}

export interface AlarmZone extends EntityBase {
  /** Ústředna. */
  panelId: Id;
  number: number;
  name: string;
  type: AlarmZoneType;
  partitionIds: Id[];
  /** Skupinová adresa KNX se stavem zóny; null = bez vazby. */
  knxAddress: string | null;
}

/** Zapojení prvku EZS (čidlo, klávesnice, siréna) k ústředně nebo expandéru. */
export interface AlarmLink extends EntityBase {
  deviceId: Id;
  unitId: Id;
  connection: AlarmConnection;
  /** Vstup jednotky od 0; jen u zapojení na vstup. */
  input: number | null;
  tamper: AlarmTamper;
  tamperInput: number | null;
  /** Sběrnice: předchozí prvek; null = přímo z jednotky. */
  afterDeviceId: Id | null;
  zoneId: Id | null;
  /** Odběr z ústředny v klidu a při poplachu, mA; chybí nebo null = podle katalogu. */
  standbyMa?: number | null;
  alarmMa?: number | null;
}

/** Nastavení slaboproudu v projektu (v2 S2 Q67, Q69). */
export interface LowVoltageSettings {
  /** Přiřazení prvků k rackům: vše do hlavního (prvního) racku, nebo podle podlaží a vzdálenosti. */
  rackAssignment: 'single' | 'perFloor';
  /** Typ datového a koaxiálního kabelu; null = uživatel ještě nevybral. */
  dataCableType: string | null;
  coaxCableType: string | null;
}

/** Rezervy délky kabelu (parametry projektu, M4 Q21); null = nezadáno. */
export interface CableReserves {
  /** Volitelné výjimky pro konce a přirážka pouze pro nákup. */
  ceilingMm?: number;
  ethernetMm?: number;
  purchasePct?: number;
  /** Rezerva v krabici u každého konce na prvku, mm. */
  boxMm: number | null;
  /** Rezerva v rozvaděči, mm. */
  panelMm: number | null;
  /** Montážní rezerva k vedené délce, %; chybí nebo null = nezadáno. */
  pct?: number | null;
}

export const AUTO_ROUTE_MODES = [
  'shortest',
  'minCrossings',
  'balanced',
  'minPenetrations',
  'reuse',
  'maintenance',
  'installation',
] as const;
export type AutoRouteMode = (typeof AUTO_ROUTE_MODES)[number];
/**
 * Elektrické propojení zásuvek obvodu při návrhu tras: `keep` = jak jsou zapojené, `chain` =
 * průběžně v optimalizovaném pořadí, `star` = každá vlastním kabelem z rozvaděče.
 */
export const SOCKET_TOPOLOGIES = ['keep', 'chain', 'star'] as const;
export type SocketTopology = (typeof SOCKET_TOPOLOGIES)[number];

/** Roviny, kterými návrh vede kabely; rovinu určuje přívod prvku (`Device.cableEntry`). */
export const AUTO_ROUTE_LAYINGS = ['floorConduit', 'ceilingConduit'] as const;
export type AutoRouteLaying = (typeof AUTO_ROUTE_LAYINGS)[number];

/** Nastavení automatického návrhu tras (preference uživatele, ne hodnoty z norem). */
export interface AutoRouteSettings {
  bendRadiiMm?: Record<string, number>;
  linkLimitM?: number;
  channelLimitM?: number;
  patchLengthM?: number;
  /** Odstup trasy od líce hrubé stěny, mm. */
  wallOffsetMm: number;
  mode: AutoRouteMode;
  /** Kabely různých obvodů smí vést stejným koridorem. */
  sharedCorridors: boolean;
  /** Trasa smí vést interiérovými dveřmi. */
  allowDoors: boolean;
  /** Trasa smí projít stěnou mezi místnostmi, když je to kratší než dveřmi. */
  allowWalls: boolean;
  topology: SocketTopology;
}
export const DEFAULT_AUTO_ROUTE: AutoRouteSettings = {
  wallOffsetMm: 200,
  mode: 'balanced',
  sharedCorridors: true,
  allowDoors: true,
  allowWalls: true,
  topology: 'keep',
};

/** Hodnota parametru pravidla zadaná v projektu (přepis profilu). */
export type RuleParamValue = number | string | boolean | null;

/**
 * Kopie katalogové položky v projektu (vlastní položky, aby byl projekt soběstačný – M2 Q4).
 * Jádro zná jen kód; strukturu ověřuje balíček katalogu.
 */
export interface CatalogItemSnapshot {
  code: string;
  [key: string]: unknown;
}

/** Výchozí montážní hodnoty projektu (nastavení, ne pravidla; SPEC Modul 2). */
export interface PlacementDefaults {
  /** Výška osy podle kategorie katalogu, mm; chybějící kategorie = null (TODO, zadá uživatel). */
  heightsMm: Record<string, number | null>;
  boxType: string | null;
  /** Krabice do sádrokartonu. */
  drywallBoxType: string | null;
}

/** Výchozí hodnoty z poznámek projektu domu (M2 Q5): zásuvky 0,3 m, spínače 1,2 m. */
export const DEFAULT_PLACEMENT: PlacementDefaults = {
  heightsMm: { socket: 300, switch: 1200 },
  boxType: 'KU 68-190',
  drywallBoxType: 'KUL 68-45/LD',
};

/**
 * Projekt. Kolekce entit jsou mapy podle ID (stabilní patche, příprava na synchronizaci),
 * pořadí drží samostatné pole ID.
 */
export const ZONE_TARGETS = ['socket', 'lighting', 'other', 'power', 'bus'] as const;
export type ZoneTarget = (typeof ZONE_TARGETS)[number];
export function expandedBounds(
  e: Pick<Equipment, 'x' | 'y' | 'widthMm' | 'heightMm'>,
  gap: number,
) {
  return {
    x: e.x - gap,
    y: e.y - gap,
    widthMm: e.widthMm + 2 * gap,
    heightMm: e.heightMm + 2 * gap,
  };
}
export interface ProtectionZone extends EntityBase {
  link?: { equipmentId: Id; gapMm: number };
  shape?: 'rect' | 'circle' | 'polygon';
  vertices?: Point[];
  fromMm?: number;
  toMm?: number;
  targets?: ZoneTarget[];

  floorId: Id;
  name: string;
  x: number;
  y: number;
  widthMm: number;
  heightMm: number;
}
export const EQUIPMENT_TYPES = [
  'bath',
  'shower',
  'basin',
  'kitchen',
  'cabinet',
  'bed',
  'sofa',
  'table',
  'chair',
  'desk',
  'wallCabinet',
  'fridge',
  'cooker',
  'dishwasher',
  'washer',
  'toilet',
] as const;
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];
export interface Equipment extends EntityBase {
  name?: string;
  /** 3D model z knihovny stavby; rozměry zůstávají na vybavení. */
  modelId?: string;
  /** Zrcadlení zleva doprava před natočením. */
  mirrored?: true;
  /** Sestava, která se vybírá a posouvá jako celek. */
  groupId?: string;
  /** Spodní hrana nad podlahou, mm; bez ní stojí na podlaze. */
  baseMm?: number;
  /** Výrobek do rozpočtu; bez něj je vybavení jen ve výkresu a 3D. */
  product?: string;
  /** Přípojky a spotřebiče, které s vybavením spojil uživatel. */
  linkedIds?: Id[];
  /** Výška nad podlahou, mm; bez ní vybavení ve výpočtu světla nestíní. */
  elevationMm?: number;
  turns?: number;
  floorId: Id;
  kind: EquipmentType;
  x: number;
  y: number;
  widthMm: number;
  heightMm: number;
}
/** `none` = společné položky a prvky mimo místnost. */
export type CostPlace = Id | 'none';
export interface Invoice {
  /** Bez `roomId` patří částka celé stavbě. */
  allocations?: { key: string; name: string; cents: number; roomId?: CostPlace }[];
  /** Základ bez DPH v haléřích, jen pro režim firmy. Chybí-li, porovnává se celá částka. */
  net?: number;
  attachment?: { assetId: string; name: string };
  id: Id;
  supplier: string;
  number: string;
  date: string;
  /** Částky v haléřích. */
  amount: number;
  paid: number;
}
/** Koeficienty rozpočtu v %. Chybějící hodnota = nezadáno, nic se nedoplňuje. */
export interface CostSettings {
  /**
   * Kdo staví. Firma: ceny bez DPH, přirážky, marže a nabídky. Svépomoc (výchozí): ceny s DPH.
   * Přepnutí uložené ceny nepřepočítá.
   */
  mode?: 'selfBuild' | 'company';
  materialMarkupPct?: number;
  workMarkupPct?: number;
  materialVatPct?: number;
  workVatPct?: number;
  reservePct?: number;
  /** Hodinová sazba práce v Kč, se kterou se násobí `CostItem.minutes`. */
  workRateCzk?: number;
  /** Prořez podle skupiny výkazu (začátek klíče řádku, např. `cable`). */
  wastePct?: Record<string, number>;
}
export const isCompany = (p: { costSettings?: CostSettings | undefined }) =>
  p.costSettings?.mode === 'company';
/** Vlastní nastavení řádku výkazu. */
export interface CostItem {
  /** Ruční prodejní cena za jednotku bez DPH; má přednost před přirážkou. */
  salePriceCzk?: number;
  wastePct?: number;
  /** Prodejní balení v jednotce řádku. */
  packQty?: number;
  /** Nabídka, podle které se kupuje. */
  offerId?: Id;
  /** Pracnost v minutách na jednotku, jen u řádků práce. */
  minutes?: number;
}
/** Kdy a odkud je cena z `materialPricesCzk`. */
export interface PriceInfo {
  /** YYYY-MM-DD */
  date: string;
  /** Dodavatel, soubor nebo prázdný text u ručně zadané ceny. */
  source: string;
}
/** Jedna verze nabídky dodavatele. Zamčená (přijatá) se nemění, nová cena je nová verze. */
export interface Offer extends EntityBase {
  supplier: string;
  number: string;
  version: number;
  date: string;
  validUntil: string | null;
  /** Ceny bez DPH za jednotku řádku výkazu. */
  items: { key: string; name: string; priceCzk: number; packQty?: number }[];
}
export interface ProcurementState {
  ordered: number;
  delivered: number;
  installed: number;
  /** Stavový štítek z `costStatuses`. */
  statusId?: string;
}
export const PROCUREMENT_STEPS = ['ordered', 'delivered', 'installed'] as const;
/** Stavový štítek položky rozpočtu. */
export interface CostStatus {
  id: string;
  /** Výchozí štítky název nemají, dodá ho překlad podle ID. */
  name?: string;
  /** #rrggbb */
  color: string;
  /** Množství, která štítek při nastavení doplní na plán (včetně předchozích kroků). */
  step?: (typeof PROCUREMENT_STEPS)[number];
}
const DEFAULT_COST_STATUSES: CostStatus[] = [
  { id: 'approved', color: '#6b4fa0' },
  { id: 'ordered', color: '#9a5200', step: 'ordered' },
  { id: 'delivered', color: '#075784', step: 'delivered' },
  { id: 'installed', color: '#1b7a4b', step: 'installed' },
];
export const costStatuses = (p: { costStatuses?: CostStatus[] | undefined }): CostStatus[] =>
  p.costStatuses ?? DEFAULT_COST_STATUSES;

export interface Project {
  costSettings?: CostSettings;
  costItems?: Record<string, CostItem>;
  offers: Record<Id, Offer>;
  /** Upravené štítky; chybí = výchozí. */
  costStatuses?: CostStatus[];
  /** Klíč řádku výkazu → místnost → množství v jednotce řádku. */
  procurement?: Record<string, Record<string, ProcurementState>>;
  diary?: DiaryEntry[];
  site?: Site;
  inspections?: Inspection[];
  siteCosts?: SiteCosts;
  siteStages?: SiteStage[];
  /** Postup stavby pro pohled v čase; bez něj platí výchozí kroky. */
  buildPlan?: BuildPlan;
  /** Vady a nedodělky mimo kontroly před zakrytím. */
  defects?: Defect[];
  /** Údržba hotového domu. */
  care?: Care[];
  /** Měřiče a jejich odečty. */
  meters?: Meter[];
  /** Adresář firem a lidí. */
  contacts?: Contact[];
  /** Poptávky a došlé nabídky. */
  tenders?: Tender[];
  /** Smlouvy s platebním kalendářem a změnami. */
  contracts?: Contract[];
  invoices?: Invoice[];
  materialPricesCzk?: Record<string, number>;
  /** Původ vlastních cen; starší cena ho nemá. */
  priceInfo?: Record<string, PriceInfo>;
  equipment: Record<Id, Equipment>;
  protectionZones: Record<Id, ProtectionZone>;
  passages: Record<Id, Passage>;
  units: Record<Id, ServiceUnit>;
  serviceSettings?: ServiceSettings;
  heat?: HeatSettings;
  energy?: EnergySettings;
  earthing?: EarthingSettings;
  /** Svorky a ochrana spojů uzemnění. */
  earthwork?: Earthwork;
  /** Potrubí složené z dílů a jeho výrobky. */
  pipework?: Pipework;
  /** Odvětrání podloží: pole, podklady a doklady. */
  radon?: Radon;
  /** Model z cizího IFC jako podklad ve 3D. */
  ifcModel?: IfcModel;
  /** Materiály ploch, uložené pohledy a porovnání slunce. */
  visual?: VisualSettings;
  /** Pozemek a okolí domu. */
  plot?: Plot;
  /** Kde na mapě dům stojí; bez toho je pozemek jen v mm projektu. */
  georef?: Georef;
  /** Volby, řezy, poznámky a revize stavebních výkresů; listy se odvozují z návrhu. */
  drawings?: DrawingSet;
  foundation?: Foundation;
  /** Části střechy. */
  roofs?: Roof[];
  /** Skladby konstrukcí použitelné v projektu. */
  constructions?: Construction[];
  stairs?: Stair[];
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
  devices: Record<Id, Device>;
  assemblies: Record<Id, Assembly>;
  panels: Record<Id, Panel>;
  panelDevices: Record<Id, PanelDevice>;
  /** Připojení prvků podle ID připojení; na jeden prvek nejvýš jedno. */
  connections: Record<Id, Connection>;
  controlLinks: Record<Id, ControlLink>;
  /** v16: popisky obvodů z výkresu elektroinstalace (M7b). */
  circuitLabels: Record<Id, CircuitLabel>;
  /** Instalační režim projektu (M3b). */
  installMode: InstallMode;
  /** Hodnoty parametrů pravidel zadané uživatelem (pravidlo → parametr → hodnota). */
  rulesOverrides: Record<string, Record<string, RuleParamValue>>;
  groupAddressScheme: GroupAddressScheme;
  /** Oblasti a role skupinových adres; chybí = `DEFAULT_KNX_SCHEME`. */
  knxScheme?: KnxScheme;
  /** Uložené údaje obvodů (fáze) podle vývodu. */
  circuits: Record<Id, Circuit>;
  busLines: Record<Id, BusLine>;
  busMembers: Record<Id, BusMember>;
  groupAddresses: Record<Id, GroupAddress>;
  routes: Record<Id, Route>;
  routeNodes: Record<Id, RouteNode>;
  routeEdges: Record<Id, RouteEdge>;
  cables: Record<Id, Cable>;
  /** v21: datové rozvaděče, jejich přístroje a propojení portů (slaboproud, v2 S2). */
  racks: Record<Id, Rack>;
  rackDevices: Record<Id, RackDevice>;
  portLinks: Record<Id, PortLink>;
  rackLinks: Record<Id, RackLink>;
  vlans: Record<Id, Vlan>;
  netAddresses: Record<Id, NetAddress>;
  alarmUnits: Record<Id, AlarmUnit>;
  alarmPartitions: Record<Id, AlarmPartition>;
  alarmZones: Record<Id, AlarmZone>;
  alarmLinks: Record<Id, AlarmLink>;
  /** Centrální povely, scény a časování KNX. */
  knxFunctions: Record<Id, KnxFunction>;
  /** Křivky svítivosti svítidel. */
  photometries: Record<Id, Photometry>;
  lowVoltage: LowVoltageSettings;
  cableReserves: CableReserves;
  /** Nastavení návrhu tras; chybí = výchozí (`DEFAULT_AUTO_ROUTE`). */
  autoRoute?: AutoRouteSettings;
  /** Povolený úbytek napětí na kabelech k LED páskům, %; zadává uživatel. */
  ledMaxDropPct?: number | null;
  /** Údaje výrobce k LED páskům podle kódu z katalogu. */
  stripSpecs?: Record<string, StripSpec>;
  /** Údaje výrobce a projektu k tvárnicím podle názvu a rozměru. */
  masonrySpecs?: Record<string, MasonrySpec>;
  /** Změněné podklady pro dimenzování kabelů; ostatní jsou z `DEFAULT_CABLE_SIZING`. */
  cableSizing?: CableSizingOverrides;
  /** Soudobost a rezerva pro bilanci příkonů; chybí = nezadáno. */
  loads?: LoadSettings;
  /** Údaje o síti v hlavním rozvaděči pro kontrolu ochran; chybí = nezadáno. */
  protection?: ProtectionSettings;
  /** Výchozí jištění pro návrh zapojení; chybí = uživatel hodnoty ještě nepotvrdil. */
  protectionDefaults?: ProtectionDefaults;
  /** Přepisy vah vedení (heuristika, M4 Q23); chybějící = výchozí hodnota v kódu. */
  routingWeights: Record<string, number>;
  /** Vlastní katalogové položky použité v projektu. */
  catalogItems: CatalogItemSnapshot[];
  placementDefaults: PlacementDefaults;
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
    devices: {},
    assemblies: {},
    panels: {},
    panelDevices: {},
    connections: {},
    controlLinks: {},
    installMode: 'classic',
    rulesOverrides: {},
    groupAddressScheme: 'functionFloor',
    circuits: {},
    busLines: {},
    busMembers: {},
    groupAddresses: {},
    routes: {},
    routeNodes: {},
    routeEdges: {},
    cables: {},
    racks: {},
    rackDevices: {},
    portLinks: {},
    rackLinks: {},
    vlans: {},
    netAddresses: {},
    alarmUnits: {},
    alarmPartitions: {},
    alarmZones: {},
    alarmLinks: {},
    knxFunctions: {},
    photometries: {},
    offers: {},
    lowVoltage: { rackAssignment: 'perFloor', dataCableType: null, coaxCableType: null },
    circuitLabels: {},
    equipment: {},
    protectionZones: {},
    passages: {},
    units: {},
    cableReserves: { boxMm: null, panelMm: null },
    routingWeights: {},
    catalogItems: [],
    placementDefaults: structuredClone(DEFAULT_PLACEMENT),
  };
}

/** Výška osy vůči čisté podlaze. */
export function conduitZ(floor: Floor, laying: 'floorConduit' | 'ceilingConduit') {
  return laying === 'floorConduit'
    ? 0 - (floor.conduitLayers?.floor.depthMm ?? 0)
    : floor.clearHeightMm + (floor.conduitLayers?.ceiling.depthMm ?? 0);
}

/** Uzly v referenční výšce sledují skladbu. Vlastní výšky se neposouvají. */
export function effectiveRouteNodes(p: Project) {
  const nodes = { ...p.routeNodes };
  for (const e of Object.values(p.routeEdges)) {
    if (e.laying !== 'floorConduit' && e.laying !== 'ceilingConduit') continue;
    for (const id of [e.a, e.b]) {
      const node = p.routeNodes[id];
      if (!node) continue;
      const floor = p.floors[node.floorId];
      if (
        !floor?.conduitLayers ||
        node.zMm !== (e.laying === 'floorConduit' ? 0 : floor.clearHeightMm)
      )
        continue;
      nodes[id] = { ...node, zMm: conduitZ(floor, e.laying) };
    }
  }
  return nodes;
}
