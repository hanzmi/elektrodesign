import type {
  AmpacityRow,
  CableInsulation,
  CableSizingSettings,
  ConductorMaterial,
} from './cable-sizing';

/**
 * Výchozí podklady dimenzování. Hodnoty jsou opsané z veřejných přetisků tabulek IEC 60364-5-52
 * ed. 3 (vzor pro ČSN 33 2000-5-52 ed. 2), ne z textu ČSN; původ a ověření v docs/OVERENI-NOREM.md.
 * Platí pro 30 °C ve vzduchu.
 */
export const DEFAULT_SIZING_SOURCE =
  'IEC 60364-5-52 ed. 3 (převzata do ČSN 33 2000-5-52 ed. 2), tab. A.52.3, B.52.2–B.52.5, B.52.10, B.52.12, B.52.14 a B.52.17, podle veřejného přetisku';

type Column = `${ConductorMaterial} ${CableInsulation} ${2 | 3}`;
const CU = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120];
const AL = CU.slice(1);

/** Vícežilové kabely, A podle průřezu. */
const TABLES: Record<Column, Record<string, number[]>> = {
  // B.52.2, E z B.52.10
  'Cu PVC 2': {
    A1: [14.5, 19.5, 26, 34, 46, 61, 80, 99, 119, 151, 182, 210],
    A2: [14, 18.5, 25, 32, 43, 57, 75, 92, 110, 139, 167, 192],
    B1: [17.5, 24, 32, 41, 57, 76, 101, 125, 151, 192, 232, 269],
    B2: [16.5, 23, 30, 38, 52, 69, 90, 111, 133, 168, 201, 232],
    C: [19.5, 27, 36, 46, 63, 85, 112, 138, 168, 213, 258, 299],
    E: [22, 30, 40, 51, 70, 94, 119, 148, 180, 232, 282, 328],
  },
  'Al PVC 2': {
    A1: [15, 20, 26, 36, 48, 63, 77, 93, 118, 142, 164],
    A2: [14.5, 19.5, 25, 33, 44, 58, 71, 86, 108, 130, 150],
    B1: [18.5, 25, 32, 44, 60, 79, 97, 118, 150, 181, 210],
    B2: [17.5, 24, 30, 41, 54, 71, 86, 104, 131, 157, 181],
    C: [21, 28, 36, 49, 66, 83, 103, 125, 160, 195, 226],
  },
  // B.52.3, E z B.52.12
  'Cu XLPE 2': {
    A1: [19, 26, 35, 45, 61, 81, 106, 131, 158, 200, 241, 278],
    A2: [18.5, 25, 33, 42, 57, 76, 99, 121, 145, 183, 220, 253],
    B1: [23, 31, 42, 54, 75, 100, 133, 164, 198, 253, 306, 354],
    B2: [22, 30, 40, 51, 69, 91, 119, 146, 175, 221, 265, 305],
    C: [24, 33, 45, 58, 80, 107, 138, 171, 209, 269, 328, 382],
    E: [26, 36, 49, 63, 86, 115, 149, 185, 225, 289, 352, 410],
  },
  'Al XLPE 2': {
    A1: [20, 27, 35, 48, 64, 84, 103, 125, 158, 191, 220],
    A2: [19.5, 26, 33, 45, 60, 78, 96, 115, 145, 175, 201],
    B1: [25, 33, 43, 59, 79, 105, 130, 157, 200, 242, 281],
    B2: [23, 31, 40, 54, 72, 94, 115, 138, 175, 210, 242],
    C: [26, 35, 45, 62, 84, 101, 126, 154, 198, 241, 280],
  },
  // B.52.4, E z B.52.10
  'Cu PVC 3': {
    A1: [13.5, 18, 24, 31, 42, 56, 73, 89, 108, 136, 164, 188],
    A2: [13, 17.5, 23, 29, 39, 52, 68, 83, 99, 125, 150, 172],
    B1: [15.5, 21, 28, 36, 50, 68, 89, 110, 134, 171, 207, 239],
    B2: [15, 20, 27, 34, 46, 62, 80, 99, 118, 149, 179, 206],
    C: [17.5, 24, 32, 41, 57, 76, 96, 119, 144, 184, 223, 259],
    E: [18.5, 25, 34, 43, 60, 80, 101, 126, 153, 196, 238, 276],
  },
  'Al PVC 3': {
    A1: [14, 18.5, 24, 32, 43, 57, 70, 84, 107, 129, 149],
    A2: [13.5, 17.5, 23, 31, 41, 53, 65, 78, 98, 118, 135],
    B1: [16.5, 22, 28, 39, 53, 70, 86, 104, 133, 161, 186],
    B2: [15.5, 21, 27, 36, 48, 62, 77, 92, 116, 139, 160],
    C: [18.5, 25, 32, 44, 59, 73, 90, 110, 140, 170, 197],
  },
  // B.52.5, E z B.52.12
  'Cu XLPE 3': {
    A1: [17, 23, 31, 40, 54, 73, 95, 117, 141, 179, 216, 249],
    A2: [16.5, 22, 30, 38, 51, 68, 89, 109, 130, 164, 197, 227],
    B1: [20, 28, 37, 48, 66, 88, 117, 144, 175, 222, 269, 312],
    B2: [19.5, 26, 35, 44, 60, 80, 105, 128, 154, 194, 233, 268],
    C: [22, 30, 40, 52, 71, 96, 119, 147, 179, 229, 278, 322],
    E: [23, 32, 42, 54, 75, 100, 127, 158, 192, 246, 298, 346],
  },
  'Al XLPE 3': {
    A1: [19, 25, 32, 44, 58, 76, 94, 113, 142, 171, 197],
    A2: [18, 24, 31, 41, 55, 71, 87, 104, 131, 157, 180],
    B1: [22, 29, 38, 52, 71, 93, 116, 140, 179, 217, 251],
    B2: [21, 28, 35, 48, 64, 84, 103, 124, 156, 188, 216],
    C: [24, 32, 41, 57, 76, 90, 112, 136, 174, 211, 245],
  },
};

const ampacity: AmpacityRow[] = Object.entries(TABLES).flatMap(([column, methods]) => {
  const [material, insulation, cores] = column.split(' ') as [
    ConductorMaterial,
    CableInsulation,
    string,
  ];
  return Object.entries(methods).flatMap(([method, values]) =>
    values.map((izA, i) => ({
      method,
      material,
      insulation,
      loadedCores: Number(cores),
      sectionMm2: (material === 'Cu' ? CU : AL)[i]!,
      izA,
    })),
  );
});

/** B.52.14: součinitel podle teploty vzduchu [°C, PVC, XLPE]. */
const TEMPERATURE: [number, number | null, number][] = [
  [10, 1.22, 1.15],
  [15, 1.17, 1.12],
  [20, 1.12, 1.08],
  [25, 1.06, 1.04],
  [30, 1, 1],
  [35, 0.94, 0.96],
  [40, 0.87, 0.91],
  [45, 0.79, 0.87],
  [50, 0.71, 0.82],
  [55, 0.61, 0.76],
  [60, 0.5, 0.71],
  [65, null, 0.65],
  [70, null, 0.58],
  [75, null, 0.5],
  [80, null, 0.41],
];

/** Mezi řádky platí nejbližší vyšší teplota; nad tabulkou null. */
export function temperatureFactor(ambientC: number, insulation: CableInsulation): number | null {
  const row = TEMPERATURE.find(([t]) => t >= ambientC);
  return row ? row[insulation === 'PVC' ? 1 : 2] : null;
}

export const DEFAULT_CABLE_SIZING: CableSizingSettings = {
  // účiník a souběh mimo trasy jsou údaje projektu, ne normy
  powerFactor: null,
  offRouteCircuits: null,
  conductivity: { Cu: null, Al: null },
  unknownLoad: 'none',
  /** A.52.3 pro vícežilové kabely; kde uložení není jednoznačné, méně příznivá možnost. */
  methods: {
    wallChase: 'C', // 57, 58: přímo ve zdivu
    floorConduit: 'B2', // 60: v trubce ve zdivu
    ceilingConduit: 'B2',
    trunking: 'B2', // 8, 9
    tray: 'C', // 30: neděrovaný žlab; děrovaný má E
    drywall: 'A2', // 2: v trubce ve stěně s tepelnou izolací
    riser: 'B2', // 42, 46: v trubce nebo kanálu v dutině
  },
  ampacity,
  temperature: { ambientC: 30, PVC: null, XLPE: null },
  /** B.52.17, řádek 1: svazek ve vzduchu, na povrchu, zapuštěný nebo zakrytý. */
  grouping: [
    [2, 0.8],
    [3, 0.7],
    [4, 0.65],
    [5, 0.6],
    [6, 0.57],
    [7, 0.54],
    [8, 0.52],
    [9, 0.5],
    [12, 0.45],
    [16, 0.41],
    [20, 0.38],
  ].map(([circuits, factor]) => ({ circuits: circuits!, factor: factor! })),
  source: DEFAULT_SIZING_SOURCE,
};
